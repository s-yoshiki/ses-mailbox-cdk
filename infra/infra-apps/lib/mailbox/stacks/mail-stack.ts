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
import { ConfigurationSet, EmailIdentity, Identity } from 'aws-cdk-lib/aws-ses';
import type { Construct } from 'constructs';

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
  readonly ingestQueue: Queue;
  readonly ingestDeadLetterQueue: Queue;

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
          recordName: record.name,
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

    this.ingestDeadLetterQueue = new Queue(this, 'IngestDeadLetterQueue', {
      encryption: QueueEncryption.SQS_MANAGED,
      retentionPeriod: Duration.days(14),
    });
    this.ingestQueue = new Queue(this, 'IngestQueue', {
      encryption: QueueEncryption.SQS_MANAGED,
      // Longer than the ingest Lambda's timeout (60 s), as SQS asks.
      visibilityTimeout: Duration.seconds(360),
      deadLetterQueue: { queue: this.ingestDeadLetterQueue, maxReceiveCount: 5 },
    });

    const receiptTopic = new Topic(this, 'ReceiptTopic');
    receiptTopic.addSubscription(
      new SqsSubscription(this.ingestQueue, { rawMessageDelivery: true }),
    );

    // Only one rule set is active per region.
    const ruleSet = new ReceiptRuleSet(this, 'RuleSet', {
      receiptRuleSetName: 'mailbox',
      dropSpam: false,
    });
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
      recipients: domains,
      enabled: true,
      scanEnabled: true,
      actions: [
        new actions.S3({ bucket: mailBucket, objectKeyPrefix: 'raw/', topic: receiptTopic }),
      ],
    });
  }
}
