import { ChangeResourceRecordSetsCommand, type Route53Client } from '@aws-sdk/client-route-53';
import {
  DescribeReceiptRuleCommand,
  UpdateReceiptRuleCommand,
  type SESClient,
} from '@aws-sdk/client-ses';
import {
  AlreadyExistsException,
  CreateEmailIdentityCommand,
  GetEmailIdentityCommand,
  PutEmailIdentityConfigurationSetAttributesCommand,
  PutEmailIdentityMailFromAttributesCommand,
  type SESv2Client,
} from '@aws-sdk/client-sesv2';
import type { DnsRecord, DomainProvisioner } from './types';

export type AwsProvisionerConfig = {
  region: string;
  hostedZone: { id: string; name: string };
  configurationSet: string;
  /** The receipt rule that stores mail, and its rule set. */
  ruleSet: string;
  rule: string;
  /** The label under each domain that takes bounces. */
  mailFromSubdomain: string;
};

export const isInZone = (domain: string, zoneName: string): boolean =>
  domain === zoneName || domain.endsWith(`.${zoneName}`);

/** The DNS records of a domain: DKIM, MX to receive, MAIL FROM (MX + SPF) and DMARC. */
export function dnsRecordsFor(
  domain: string,
  dkimTokens: string[],
  config: Pick<AwsProvisionerConfig, 'region' | 'mailFromSubdomain'>,
): DnsRecord[] {
  const mailFrom = `${config.mailFromSubdomain}.${domain}`;
  return [
    ...dkimTokens.map((token) => ({
      type: 'CNAME' as const,
      name: `${token}._domainkey.${domain}`,
      value: `${token}.dkim.amazonses.com`,
    })),
    { type: 'MX', name: domain, value: `10 inbound-smtp.${config.region}.amazonaws.com` },
    { type: 'MX', name: mailFrom, value: `10 feedback-smtp.${config.region}.amazonses.com` },
    { type: 'TXT', name: mailFrom, value: '"v=spf1 include:amazonses.com ~all"' },
    { type: 'TXT', name: `_dmarc.${domain}`, value: '"v=DMARC1; p=none"' },
  ];
}

export class AwsDomainProvisioner implements DomainProvisioner {
  constructor(
    private readonly clients: { sesv2: SESv2Client; ses: SESClient; route53: Route53Client },
    private readonly config: AwsProvisionerConfig,
  ) {}

  async provision(domain: string) {
    const { sesv2, ses, route53 } = this.clients;
    const { config } = this;

    try {
      await sesv2.send(new CreateEmailIdentityCommand({ EmailIdentity: domain }));
    } catch (error) {
      if (!(error instanceof AlreadyExistsException)) throw error;
    }
    await sesv2.send(
      new PutEmailIdentityMailFromAttributesCommand({
        EmailIdentity: domain,
        MailFromDomain: `${config.mailFromSubdomain}.${domain}`,
        BehaviorOnMxFailure: 'USE_DEFAULT_VALUE',
      }),
    );
    await sesv2.send(
      new PutEmailIdentityConfigurationSetAttributesCommand({
        EmailIdentity: domain,
        ConfigurationSetName: config.configurationSet,
      }),
    );
    const identity = await sesv2.send(new GetEmailIdentityCommand({ EmailIdentity: domain }));
    const records = dnsRecordsFor(domain, identity.DkimAttributes?.Tokens ?? [], config);

    // The rule that stores mail lists the domains it covers.
    const { Rule } = await ses.send(
      new DescribeReceiptRuleCommand({ RuleSetName: config.ruleSet, RuleName: config.rule }),
    );
    if (!Rule) throw new Error(`receipt rule ${config.rule} not found`);
    if (!Rule.Recipients?.includes(domain)) {
      await ses.send(
        new UpdateReceiptRuleCommand({
          RuleSetName: config.ruleSet,
          Rule: { ...Rule, Recipients: [...(Rule.Recipients ?? []), domain] },
        }),
      );
    }

    const managed = isInZone(domain, config.hostedZone.name);
    if (managed) {
      await route53.send(
        new ChangeResourceRecordSetsCommand({
          HostedZoneId: config.hostedZone.id,
          ChangeBatch: {
            Changes: groupRecords(records).map((set) => ({
              Action: 'UPSERT' as const,
              ResourceRecordSet: set,
            })),
          },
        }),
      );
    }
    return { records, managed };
  }

  async isVerified(domain: string): Promise<boolean> {
    const identity = await this.clients.sesv2.send(
      new GetEmailIdentityCommand({ EmailIdentity: domain }),
    );
    return (
      identity.DkimAttributes?.Status === 'SUCCESS' || identity.VerifiedForSendingStatus === true
    );
  }
}

/** Route 53 wants one record set per name and type, with all its values. */
function groupRecords(records: DnsRecord[]) {
  const sets = new Map<
    string,
    { Name: string; Type: DnsRecord['type']; TTL: number; ResourceRecords: { Value: string }[] }
  >();
  for (const record of records) {
    const id = `${record.type} ${record.name}`;
    const set = sets.get(id) ?? {
      Name: record.name,
      Type: record.type,
      TTL: 300,
      ResourceRecords: [],
    };
    set.ResourceRecords.push({ Value: record.value });
    sets.set(id, set);
  }
  return [...sets.values()];
}
