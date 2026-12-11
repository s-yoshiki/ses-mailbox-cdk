import { App, type Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { parseConfig } from './config';
import { MailboxEnvironment } from './mailbox-environment';

const config = parseConfig({
  account: '111111111111',
  region: 'ap-northeast-1',
  hostedZone: { name: 'example.com', id: 'Z0000000000000000000' },
  webDomain: 'mail.example.com',
  bootstrapDomains: ['mail.example.com', 'team.example.com'],
  site: { name: 'Mailbox' },
});

const stage = new MailboxEnvironment(new App(), 'Test', { config });
const templateOf = (id: string) => Template.fromStack(stage.node.findChild(id) as Stack);

describe('MailboxEnvironment', () => {
  it('defines the data and mail stacks', () => {
    expect(
      stage
        .synth()
        .stacks.map((stack) => stack.stackName)
        .toSorted(),
    ).toEqual(['Test-Data', 'Test-Mail']);
  });

  it('keeps the mail encrypted, private and retained', () => {
    const template = templateOf('Data');
    template.hasResourceProperties('AWS::S3::Bucket', {
      BucketEncryption: Match.anyValue(),
      PublicAccessBlockConfiguration: Match.objectLike({ BlockPublicPolicy: true }),
    });
    template.hasResource('AWS::S3::Bucket', { DeletionPolicy: 'Retain' });
    template.hasResource('AWS::DynamoDB::Table', { DeletionPolicy: 'Retain' });
  });

  it('sets up one identity per domain with MX, SPF and DMARC records', () => {
    const template = templateOf('Mail');
    template.resourceCountIs('AWS::SES::EmailIdentity', 2);
    template.hasResourceProperties('AWS::Route53::RecordSet', {
      Type: 'MX',
      Name: 'mail.example.com.',
      ResourceRecords: ['10 inbound-smtp.ap-northeast-1.amazonaws.com'],
    });
    template.hasResourceProperties('AWS::Route53::RecordSet', {
      Type: 'TXT',
      Name: 'bounce.team.example.com.',
    });
    template.hasResourceProperties('AWS::Route53::RecordSet', {
      Type: 'TXT',
      Name: '_dmarc.mail.example.com.',
      ResourceRecords: ['"v=DMARC1; p=none"'],
    });
  });
});
