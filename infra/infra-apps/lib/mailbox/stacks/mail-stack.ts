import { Stack, type StackProps } from 'aws-cdk-lib';
import { CnameRecord, MxRecord, PublicHostedZone, TxtRecord } from 'aws-cdk-lib/aws-route53';
import { ConfigurationSet, EmailIdentity, Identity } from 'aws-cdk-lib/aws-ses';
import type { Construct } from 'constructs';

export type MailStackProps = StackProps & {
  hostedZone: { name: string; id: string };
  /** The domains that receive and send mail. Each is the hosted zone or a name inside it. */
  domains: string[];
  mailFromSubdomain: string;
  dmarcPolicy: 'none' | 'quarantine' | 'reject';
};

/**
 * The SES side of each domain: the identity with DKIM and a MAIL FROM domain, and the DNS records
 * that go with it (MX to receive, SPF on the MAIL FROM domain, DMARC). The domain may be a
 * subdomain of the hosted zone, so the DKIM records are written here rather than by the identity.
 * The receipt rules that store the mail come in the next phase.
 */
export class MailStack extends Stack {
  readonly configurationSet: ConfigurationSet;

  constructor(
    scope: Construct,
    id: string,
    { hostedZone, domains, mailFromSubdomain, dmarcPolicy, ...props }: MailStackProps,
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
  }
}
