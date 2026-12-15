import { Duration, Stack, type StackProps } from 'aws-cdk-lib';
import {
  AwsCustomResource,
  AwsCustomResourcePolicy,
  PhysicalResourceId,
} from 'aws-cdk-lib/custom-resources';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import { ReceiptRuleSet } from 'aws-cdk-lib/aws-ses';
import * as actions from 'aws-cdk-lib/aws-ses-actions';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { SqsSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import { CnameRecord, MxRecord, PublicHostedZone, TxtRecord } from 'aws-cdk-lib/aws-route53';
import {
  ConfigurationSet,
  ConfigurationSetEventDestination,
  EmailIdentity,
  EmailSendingEvent,
  EventDestination,
  Identity,
  SuppressionReasons,
} from 'aws-cdk-lib/aws-ses';
import type { Construct } from 'constructs';

/** A queue that retries a message five times and then parks it in a dead-letter queue for 14 days. */
function queueWithDeadLetter(scope: Construct, id: string) {
  const deadLetterQueue = new Queue(scope, `${id}DeadLetterQueue`, {
    encryption: QueueEncryption.SQS_MANAGED,
    retentionPeriod: Duration.days(14),
  });
  const queue = new Queue(scope, `${id}Queue`, {
    encryption: QueueEncryption.SQS_MANAGED,
    // Longer than the consuming Lambda's timeout (60 s), as SQS asks.
    visibilityTimeout: Duration.seconds(360),
    deadLetterQueue: { queue: deadLetterQueue, maxReceiveCount: 5 },
  });
  return { queue, deadLetterQueue };
}

const activateRuleSet = (ruleSetName?: string) => ({
  service: 'SES',
  action: 'setActiveReceiptRuleSet',
  parameters: ruleSetName ? { RuleSetName: ruleSetName } : {},
  physicalResourceId: PhysicalResourceId.of('ActiveReceiptRuleSet'),
});

export type MailStackProps = StackProps & {
  hostedZone: { name: string; id: string };
  /** The domains that receive and send mail. Each is the hosted zone or a name inside it. */
  domains: string[];
  mailFromSubdomain: string;
  dmarcPolicy: 'none' | 'quarantine' | 'reject';
  /** Where SES stores the raw mail, under `raw/`. */
  mailBucket: IBucket;
};

/**
 * The SES side of each domain: the identity with DKIM and a MAIL FROM domain, and the DNS records
 * that go with it (MX to receive, SPF on the MAIL FROM domain, DMARC). The domain may be a
 * subdomain of the hosted zone, so the DKIM records are written here rather than by the identity.
 * One receipt rule stores every mail for these domains in S3 and announces it on a topic, which a
 * queue (with a dead-letter queue) hands to the ingest Lambda.
 */
export class MailStack extends Stack {
  readonly configurationSet: ConfigurationSet;
  /** Receipt notifications, one per stored mail. */
  readonly ruleSet: ReceiptRuleSet;
  /** The rule that stores mail. Domains are added to its recipients at run time. */
  readonly ruleName = 'Store';
  readonly ingestQueue: Queue;
  readonly ingestDeadLetterQueue: Queue;
  /** Delivery events (delivery, bounce, complaint, reject, delay) of the mail sent with the configuration set. */
  readonly eventsQueue: Queue;
  readonly eventsDeadLetterQueue: Queue;

  constructor(
    scope: Construct,
    id: string,
    { hostedZone, domains, mailFromSubdomain, dmarcPolicy, mailBucket, ...props }: MailStackProps,
  ) {
    super(scope, id, props);

    const zone = PublicHostedZone.fromPublicHostedZoneAttributes(this, 'Zone', {
      hostedZoneId: hostedZone.id,
      zoneName: hostedZone.name,
    });

    this.configurationSet = new ConfigurationSet(this, 'ConfigurationSet', {
      reputationMetrics: true,
      sendingEnabled: true,
      // SES itself also stops sending to addresses that bounced or complained, in this account.
      suppressionReasons: SuppressionReasons.BOUNCES_AND_COMPLAINTS,
    });

    for (const domain of domains) {
      const key = domain.replace(/[^a-zA-Z0-9]/g, '');
      const mailFrom = `${mailFromSubdomain}.${domain}`;

      const identity = new EmailIdentity(this, `Identity${key}`, {
        identity: Identity.domain(domain),
        mailFromDomain: mailFrom,
        configurationSet: this.configurationSet,
      });

      identity.dkimRecords.forEach((record, index) => {
        new CnameRecord(this, `Dkim${key}${index}`, {
          zone,
          // SES gives the full name; the trailing dot stops CDK from appending the zone to it.
          recordName: `${record.name}.`,
          domainName: record.value,
        });
      });

      // Mail to the domain goes to SES.
      new MxRecord(this, `Mx${key}`, {
        zone,
        recordName: domain,
        values: [{ priority: 10, hostName: `inbound-smtp.${this.region}.amazonaws.com` }],
      });
      // The MAIL FROM domain takes the bounces, and its SPF makes the envelope sender match.
      new MxRecord(this, `MailFromMx${key}`, {
        zone,
        recordName: mailFrom,
        values: [{ priority: 10, hostName: `feedback-smtp.${this.region}.amazonses.com` }],
      });
      new TxtRecord(this, `MailFromSpf${key}`, {
        zone,
        recordName: mailFrom,
        values: ['v=spf1 include:amazonses.com ~all'],
      });
      new TxtRecord(this, `Dmarc${key}`, {
        zone,
        recordName: `_dmarc.${domain}`,
        values: [`v=DMARC1; p=${dmarcPolicy}`],
      });
    }

    ({ queue: this.ingestQueue, deadLetterQueue: this.ingestDeadLetterQueue } = queueWithDeadLetter(
      this,
      'Ingest',
    ));
    ({ queue: this.eventsQueue, deadLetterQueue: this.eventsDeadLetterQueue } = queueWithDeadLetter(
      this,
      'Events',
    ));

    const receiptTopic = new Topic(this, 'ReceiptTopic');
    receiptTopic.addSubscription(
      new SqsSubscription(this.ingestQueue, { rawMessageDelivery: true }),
    );

    const eventsTopic = new Topic(this, 'EventsTopic');
    eventsTopic.addSubscription(
      new SqsSubscription(this.eventsQueue, { rawMessageDelivery: true }),
    );
    new ConfigurationSetEventDestination(this, 'Events', {
      configurationSet: this.configurationSet,
      destination: EventDestination.snsTopic(eventsTopic),
      events: [
        EmailSendingEvent.DELIVERY,
        EmailSendingEvent.BOUNCE,
        EmailSendingEvent.COMPLAINT,
        EmailSendingEvent.REJECT,
        EmailSendingEvent.DELIVERY_DELAY,
      ],
    });

    // Only one rule set is active per region.
    const ruleSet = (this.ruleSet = new ReceiptRuleSet(this, 'RuleSet', {
      receiptRuleSetName: 'mailbox',
      dropSpam: false,
    }));
    // CloudFormation cannot activate a rule set, so a custom resource does. On delete it
    // deactivates, which the rule set needs before it can be removed.
    const activation = new AwsCustomResource(this, 'ActivateRuleSet', {
      onCreate: activateRuleSet(ruleSet.receiptRuleSetName),
      onUpdate: activateRuleSet(ruleSet.receiptRuleSetName),
      onDelete: activateRuleSet(),
      policy: AwsCustomResourcePolicy.fromSdkCalls({
        resources: AwsCustomResourcePolicy.ANY_RESOURCE,
      }),
    });
    activation.node.addDependency(ruleSet);

    ruleSet.addRule('Store', {
      receiptRuleName: this.ruleName,
      recipients: domains,
      enabled: true,
      scanEnabled: true,
      actions: [
        new actions.S3({ bucket: mailBucket, objectKeyPrefix: 'raw/', topic: receiptTopic }),
      ],
    });
  }
}
