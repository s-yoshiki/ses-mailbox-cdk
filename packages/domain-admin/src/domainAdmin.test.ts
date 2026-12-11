import { describe, expect, it } from 'vitest';
import { AwsDomainProvisioner, dnsRecordsFor, isInZone } from './index';

const config = {
  region: 'ap-northeast-1',
  hostedZone: { id: 'Z1', name: 'example.com' },
  configurationSet: 'cfg',
  ruleSet: 'mailbox',
  rule: 'Store',
  mailFromSubdomain: 'bounce',
};

describe('isInZone', () => {
  it('accepts the zone and its subdomains, not look-alikes', () => {
    expect(isInZone('example.com', 'example.com')).toBe(true);
    expect(isInZone('mail.example.com', 'example.com')).toBe(true);
    expect(isInZone('notexample.com', 'example.com')).toBe(false);
    expect(isInZone('example.com.evil.org', 'example.com')).toBe(false);
  });
});

describe('dnsRecordsFor', () => {
  it('lists DKIM, MX, MAIL FROM and DMARC records', () => {
    const records = dnsRecordsFor('mail.example.com', ['t1', 't2', 't3'], config);
    expect(records.filter((record) => record.type === 'CNAME')).toHaveLength(3);
    expect(records).toContainEqual({
      type: 'MX',
      name: 'mail.example.com',
      value: '10 inbound-smtp.ap-northeast-1.amazonaws.com',
    });
    expect(records).toContainEqual({
      type: 'TXT',
      name: 'bounce.mail.example.com',
      value: '"v=spf1 include:amazonses.com ~all"',
    });
  });
});

function clients(options: { recipients?: string[] } = {}) {
  const calls: Array<{ name: string; input: any }> = [];
  const record = (reply: (name: string) => unknown) => ({
    send: async (command: { constructor: { name: string }; input: unknown }) => {
      calls.push({ name: command.constructor.name, input: command.input });
      return reply(command.constructor.name);
    },
  });
  return {
    calls,
    clients: {
      sesv2: record((name) =>
        name === 'GetEmailIdentityCommand'
          ? { DkimAttributes: { Tokens: ['a', 'b', 'c'], Status: 'PENDING' } }
          : {},
      ),
      ses: record((name) =>
        name === 'DescribeReceiptRuleCommand'
          ? {
              Rule: {
                Name: 'Store',
                Recipients: options.recipients ?? ['mail.example.com'],
                Actions: [],
              },
            }
          : {},
      ),
      route53: record(() => ({})),
    } as never,
  };
}

describe('AwsDomainProvisioner', () => {
  it('sets up a domain in the managed zone and writes its records', async () => {
    const { calls, clients: c } = clients();
    const result = await new AwsDomainProvisioner(c, config).provision('team.example.com');

    expect(result.managed).toBe(true);
    const update = calls.find((call) => call.name === 'UpdateReceiptRuleCommand');
    expect(update?.input.Rule.Recipients).toEqual(['mail.example.com', 'team.example.com']);
    const change = calls.find((call) => call.name === 'ChangeResourceRecordSetsCommand');
    expect(change?.input.HostedZoneId).toBe('Z1');
    // Two MX values are separate names, so each is its own record set; DKIM has three.
    expect(
      change?.input.ChangeBatch.Changes.map(
        (entry: any) => entry.ResourceRecordSet.Type,
      ).toSorted(),
    ).toEqual(['CNAME', 'CNAME', 'CNAME', 'MX', 'MX', 'TXT', 'TXT']);
  });

  it('leaves DNS alone for a domain outside the zone, and returns the records to add', async () => {
    const { calls, clients: c } = clients();
    const result = await new AwsDomainProvisioner(c, config).provision('other.org');
    expect(result.managed).toBe(false);
    expect(result.records.length).toBeGreaterThan(0);
    expect(calls.some((call) => call.name === 'ChangeResourceRecordSetsCommand')).toBe(false);
  });

  it('does not touch the receipt rule again when the domain is already in it', async () => {
    const { calls, clients: c } = clients({ recipients: ['team.example.com'] });
    await new AwsDomainProvisioner(c, config).provision('team.example.com');
    expect(calls.some((call) => call.name === 'UpdateReceiptRuleCommand')).toBe(false);
  });
});
