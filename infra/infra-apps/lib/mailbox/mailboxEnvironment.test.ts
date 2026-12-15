import { App, type Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Code } from 'aws-cdk-lib/aws-lambda';
import { Source } from 'aws-cdk-lib/aws-s3-deployment';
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

const stage = new MailboxEnvironment(new App(), 'Test', {
  config,
  webAssets: [Source.data('index.html', '<html></html>')],
});
const templateOf = (id: string) => Template.fromStack(stage.node.findChild(id) as Stack);

describe('MailboxEnvironment', () => {
  it('defines the data, mail, auth, backend, certificate and web stacks', () => {
    expect(
      stage
        .synth()
        .stacks.map((stack) => stack.stackName)
        .toSorted(),
    ).toEqual([
      'Test-Auth',
      'Test-Backend',
      'Test-Certificate',
      'Test-Data',
      'Test-Mail',
      'Test-Monitoring',
      'Test-Web',
    ]);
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

  it('writes each DKIM record under the identity name, without the zone appended again', () => {
    const records = Object.values(
      templateOf('Mail').findResources('AWS::Route53::RecordSet'),
    ).filter((resource) => resource.Properties.Type === 'CNAME');

    expect(records).toHaveLength(6);
    for (const { Properties } of records) {
      const name = JSON.stringify(Properties.Name);
      expect(name).toContain('DkimDNSTokenName');
      expect(name).not.toContain('example.com');
      // The name is the token followed by a lone dot (a fully qualified name).
      expect(Properties.Name['Fn::Join'][1].at(-1)).toBe('.');
    }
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

  it('is private: no self sign-up, MFA optional, invitations only', () => {
    const template = templateOf('Auth');
    template.hasResourceProperties('AWS::Cognito::UserPool', {
      AdminCreateUserConfig: Match.objectLike({ AllowAdminCreateUserOnly: true }),
      MfaConfiguration: 'OPTIONAL',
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

  it('serves the web app privately: OAC, HTTPS only, strict headers, noindex', () => {
    const template = templateOf('Web');
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        Aliases: ['mail.example.com'],
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
        CacheBehaviors: [
          Match.objectLike({ PathPattern: '/api/*', ViewerProtocolPolicy: 'https-only' }),
        ],
      }),
    });
    template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: Match.objectLike({
        SecurityHeadersConfig: Match.objectLike({
          FrameOptions: { FrameOption: 'DENY', Override: true },
          ContentSecurityPolicy: Match.objectLike({ Override: true }),
        }),
        CustomHeadersConfig: {
          Items: Match.arrayWith([Match.objectLike({ Header: 'X-Robots-Tag' })]),
        },
      }),
    });
    // The policy names the Cognito domain, so it is a token and is checked as text.
    const [policy] = Object.values(
      template.findResources('AWS::CloudFront::ResponseHeadersPolicy'),
    );
    const csp = JSON.stringify(
      policy?.Properties.ResponseHeadersPolicyConfig.SecurityHeadersConfig.ContentSecurityPolicy,
    );
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-eval');
    // The bucket itself is never public.
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: Match.objectLike({ BlockPublicAcls: true }),
    });
  });

  it('points the domain at CloudFront without disturbing the MX records', () => {
    const template = templateOf('Web');
    template.hasResourceProperties('AWS::Route53::RecordSet', {
      Type: 'A',
      Name: 'mail.example.com.',
    });
    template.hasResourceProperties('AWS::Route53::RecordSet', {
      Type: 'AAAA',
      Name: 'mail.example.com.',
    });
  });

  it('leaves the web stacks out until the app is built', () => {
    const bare = new MailboxEnvironment(new App(), 'Bare', { config });
    expect(bare.synth().stacks.map((stack) => stack.stackName)).not.toContain('Bare-Web');
  });

  it('signs in with managed login, where a passkey may replace the password', () => {
    const template = templateOf('Auth');
    template.hasResourceProperties('AWS::Cognito::UserPool', {
      Policies: Match.objectLike({
        SignInPolicy: { AllowedFirstAuthFactors: ['PASSWORD', 'WEB_AUTHN'] },
      }),
      WebAuthnRelyingPartyID: 'mbx-111111111111.auth.ap-northeast-1.amazoncognito.com',
      WebAuthnUserVerification: 'required',
      WebAuthnFactorConfiguration: 'MULTI_FACTOR_WITH_USER_VERIFICATION',
      MfaConfiguration: 'OPTIONAL',
    });
    template.hasResourceProperties('AWS::Cognito::UserPoolDomain', { ManagedLoginVersion: 2 });
    template.resourceCountIs('AWS::Cognito::ManagedLoginBranding', 1);
  });

  describe('monitoring', () => {
    const alerting = new MailboxEnvironment(new App(), 'Alert', {
      config: parseConfig({ ...config, alertEmail: 'ops@example.com', monthlyBudgetUsd: 50 }),
    });
    const monitoring = Template.fromStack(alerting.node.findChild('Monitoring') as Stack);

    it('alarms on every dead-letter queue and every Lambda', () => {
      // 2 queues + ingest/events/api + 2 SES reputation alarms.
      monitoring.resourceCountIs('AWS::CloudWatch::Alarm', 7);
      monitoring.hasResourceProperties('AWS::CloudWatch::Alarm', {
        MetricName: 'ApproximateNumberOfMessagesVisible',
        Threshold: 1,
      });
      monitoring.resourceCountIs('AWS::CloudWatch::Dashboard', 1);
    });

    it('tells the configured address, and watches the budget', () => {
      monitoring.hasResourceProperties('AWS::SNS::Subscription', {
        Protocol: 'email',
        Endpoint: 'ops@example.com',
      });
      monitoring.hasResourceProperties('AWS::Budgets::Budget', {
        Budget: Match.objectLike({ BudgetLimit: { Amount: 50, Unit: 'USD' } }),
      });
    });

    it('has no budget without an address to tell', () => {
      templateOf('Monitoring').resourceCountIs('AWS::Budgets::Budget', 0);
    });
  });

  describe('search', () => {
    const withSearch = new MailboxEnvironment(new App(), 'Search', {
      config,
      searchCode: Code.fromInline('exports.handler = async () => ({})'),
    });
    const template = Template.fromStack(withSearch.node.findChild('Backend') as Stack);

    it('has a search Lambda and a scheduled indexer, with room for DuckDB', () => {
      template.hasResourceProperties('AWS::Lambda::Function', {
        Handler: 'lambda.searchHandler',
        Architectures: ['arm64'],
        MemorySize: 1769,
        EphemeralStorage: { Size: 1024 },
      });
      template.hasResourceProperties('AWS::Lambda::Function', { Handler: 'lambda.indexerHandler' });
      template.hasResourceProperties('AWS::Events::Rule', {
        ScheduleExpression: 'rate(5 minutes)',
      });
    });

    it('lets only the API function invoke the search Lambda, and points it there', () => {
      const policies = JSON.stringify(template.findResources('AWS::IAM::Policy'));
      expect(policies).toContain('lambda:InvokeFunction');
      const functions = Object.values(template.findResources('AWS::Lambda::Function'));
      const api = functions.find(
        (fn) => fn.Properties.Environment?.Variables?.USER_POOL_ID !== undefined,
      );
      expect(api?.Properties.Environment.Variables.SEARCH_FUNCTION).toBeDefined();
      template.resourcePropertiesCountIs(
        'AWS::Lambda::Permission',
        { Action: 'lambda:InvokeFunction', Principal: 'apigateway.amazonaws.com' },
        1,
      );
    });

    it('is left out when the search app is not built', () => {
      const bare = new MailboxEnvironment(new App(), 'NoSearch', { config });
      const backend = Template.fromStack(bare.node.findChild('Backend') as Stack);
      backend.resourceCountIs('AWS::Events::Rule', 0);
    });
  });
});
