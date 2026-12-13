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
  it('defines the data, mail, auth and backend stacks', () => {
    expect(
      stage
        .synth()
        .stacks.map((stack) => stack.stackName)
        .toSorted(),
    ).toEqual(['Test-Auth', 'Test-Backend', 'Test-Data', 'Test-Mail']);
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

  it('stores mail from SES in S3 with a notification, and activates the rule set', () => {
    const template = templateOf('Mail');
    template.hasResourceProperties('AWS::SES::ReceiptRule', {
      Rule: Match.objectLike({
        Recipients: ['mail.example.com', 'team.example.com'],
        Actions: [Match.objectLike({ S3Action: Match.objectLike({ ObjectKeyPrefix: 'raw/' }) })],
      }),
    });
    template.hasResourceProperties('Custom::AWS', Match.objectLike({ Create: Match.anyValue() }));
  });

  it('retries a failing mail five times, then keeps it in the dead-letter queue', () => {
    templateOf('Mail').hasResourceProperties('AWS::SQS::Queue', {
      RedrivePolicy: Match.objectLike({ maxReceiveCount: 5 }),
    });
  });

  it('feeds the ingest Lambda from the queue with partial batch failures', () => {
    const template = templateOf('Backend');
    template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      FunctionResponseTypes: ['ReportBatchItemFailures'],
      BatchSize: 10,
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      Architectures: ['arm64'],
      Runtime: 'nodejs22.x',
    });
  });

  it('reports delivery events of the configuration set to a queue, and suppresses bounces', () => {
    const template = templateOf('Mail');
    template.hasResourceProperties('AWS::SES::ConfigurationSetEventDestination', {
      EventDestination: Match.objectLike({
        Enabled: true,
        MatchingEventTypes: ['delivery', 'bounce', 'complaint', 'reject', 'deliveryDelay'],
      }),
    });
    template.hasResourceProperties('AWS::SES::ConfigurationSet', {
      SuppressionOptions: { SuppressedReasons: ['BOUNCE', 'COMPLAINT'] },
    });
    // The ingest and the events queues each have a dead-letter queue.
    template.resourceCountIs('AWS::SQS::Queue', 4);
  });

  it('runs the events Lambda from its queue', () => {
    templateOf('Backend').resourceCountIs('AWS::Lambda::EventSourceMapping', 2);
  });

  it('is private: no self sign-up, MFA required, invitations only', () => {
    const template = templateOf('Auth');
    template.hasResourceProperties('AWS::Cognito::UserPool', {
      AdminCreateUserConfig: Match.objectLike({ AllowAdminCreateUserOnly: true }),
      MfaConfiguration: 'ON',
      EnabledMfas: ['SOFTWARE_TOKEN_MFA'],
    });
    template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      CallbackURLs: ['https://mail.example.com/', 'http://localhost:5173/'],
      GenerateSecret: false,
    });
  });

  it('puts every API route behind the JWT authorizer', () => {
    const template = templateOf('Backend');
    template.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', { AuthorizerType: 'JWT' });
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'ANY /api/{proxy+}',
      AuthorizationType: 'JWT',
    });
  });

  it("limits the API Lambda's DNS access to the one hosted zone", () => {
    const [policy] = Object.values(templateOf('Backend').findResources('AWS::IAM::Policy')).filter(
      (resource) => JSON.stringify(resource).includes('route53:ChangeResourceRecordSets'),
    );
    const statement = policy?.Properties.PolicyDocument.Statement.find(
      (entry: { Action: unknown }) => JSON.stringify(entry.Action).includes('route53'),
    );
    expect(JSON.stringify(statement.Resource)).toContain('hostedzone/Z0000000000000000000');
  });
});
