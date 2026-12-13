import { Duration, Stack, type StackProps } from 'aws-cdk-lib';
import { HttpApi, HttpMethod } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import type { IUserPool, IUserPoolClient } from 'aws-cdk-lib/aws-cognito';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { IKey } from 'aws-cdk-lib/aws-kms';
import { Architecture, Runtime } from 'aws-cdk-lib/aws-lambda';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { IQueue } from 'aws-cdk-lib/aws-sqs';
import type { Construct } from 'constructs';
import { join } from 'node:path';

const repositoryRoot = join(import.meta.dirname, '..', '..', '..', '..', '..');

/** A Lambda built from an app in `apps/`: bundled by esbuild, arm64, one log group with a retention. */
function appFunction(
  scope: Construct,
  id: string,
  options: {
    app: string;
    entry?: string;
    environment?: Record<string, string>;
    timeout?: Duration;
    memorySize?: number;
  },
): NodejsFunction {
  return new NodejsFunction(scope, id, {
    entry: join(repositoryRoot, 'apps', options.app, 'src', options.entry ?? 'lambda.ts'),
    depsLockFilePath: join(repositoryRoot, 'pnpm-lock.yaml'),
    projectRoot: repositoryRoot,
    runtime: Runtime.NODEJS_22_X,
    architecture: Architecture.ARM_64,
    memorySize: options.memorySize ?? 512,
    timeout: options.timeout ?? Duration.seconds(30),
    environment: { NODE_OPTIONS: '--enable-source-maps', ...options.environment },
    logRetention: RetentionDays.ONE_MONTH,
    bundling: { sourceMap: true, minify: false, target: 'node22' },
  });
}

export type BackendStackProps = StackProps & {
  table: ITable;
  mailBucket: IBucket;
  key: IKey;
  ingestQueue: IQueue;
  eventsQueue: IQueue;
  userPool: IUserPool;
  userPoolClient: IUserPoolClient;
  hostedZone: { id: string; name: string };
  configurationSetName: string;
  ruleSetName: string;
  ruleName: string;
  mailFromSubdomain: string;
};

/** The queue-driven Lambdas: `ingest` stores each received mail, `events` applies delivery events. */
export class BackendStack extends Stack {
  readonly ingestFunction: NodejsFunction;
  readonly eventsFunction: NodejsFunction;
  readonly apiFunction: NodejsFunction;
  readonly httpApi: HttpApi;

  constructor(
    scope: Construct,
    id: string,
    {
      table,
      mailBucket,
      key,
      ingestQueue,
      eventsQueue,
      userPool,
      userPoolClient,
      hostedZone,
      configurationSetName,
      ruleSetName,
      ruleName,
      mailFromSubdomain,
      ...props
    }: BackendStackProps,
  ) {
    super(scope, id, props);

    this.ingestFunction = appFunction(this, 'Ingest', {
      app: 'ingest',
      timeout: Duration.seconds(60),
      memorySize: 1024,
      environment: { TABLE_NAME: table.tableName, MAIL_BUCKET: mailBucket.bucketName },
    });
    table.grantReadWriteData(this.ingestFunction);
    mailBucket.grantRead(this.ingestFunction, 'raw/*');
    mailBucket.grantPut(this.ingestFunction, 'attachments/*');
    key.grantEncryptDecrypt(this.ingestFunction);

    this.ingestFunction.addEventSource(
      new SqsEventSource(ingestQueue, { batchSize: 10, reportBatchItemFailures: true }),
    );

    this.eventsFunction = appFunction(this, 'Events', {
      app: 'events',
      timeout: Duration.seconds(60),
      environment: { TABLE_NAME: table.tableName },
    });
    table.grantReadWriteData(this.eventsFunction);
    key.grantEncryptDecrypt(this.eventsFunction);
    this.eventsFunction.addEventSource(
      new SqsEventSource(eventsQueue, { batchSize: 10, reportBatchItemFailures: true }),
    );

    this.apiFunction = appFunction(this, 'Api', {
      app: 'api',
      timeout: Duration.seconds(29),
      memorySize: 1024,
      environment: {
        TABLE_NAME: table.tableName,
        MAIL_BUCKET: mailBucket.bucketName,
        USER_POOL_ID: userPool.userPoolId,
        HOSTED_ZONE_ID: hostedZone.id,
        HOSTED_ZONE_NAME: hostedZone.name,
        CONFIGURATION_SET: configurationSetName,
        RULE_SET: ruleSetName,
        RULE_NAME: ruleName,
        MAIL_FROM_SUBDOMAIN: mailFromSubdomain,
      },
    });
    table.grantReadWriteData(this.apiFunction);
    mailBucket.grantRead(this.apiFunction, 'raw/*');
    mailBucket.grantRead(this.apiFunction, 'attachments/*');
    mailBucket.grantReadWrite(this.apiFunction, 'sent/*');
    key.grantEncryptDecrypt(this.apiFunction);

    const partition = this.partition;
    const sesArn = (resource: string) =>
      `arn:${partition}:ses:${this.region}:${this.account}:${resource}`;
    this.apiFunction.addToRolePolicy(
      new PolicyStatement({
        // Sending, and setting up a domain's identity (DKIM, MAIL FROM).
        actions: [
          'ses:SendEmail',
          'ses:CreateEmailIdentity',
          'ses:GetEmailIdentity',
          'ses:PutEmailIdentityMailFromAttributes',
          'ses:PutEmailIdentityConfigurationSetAttributes',
        ],
        resources: [sesArn('identity/*'), sesArn(`configuration-set/${configurationSetName}`)],
      }),
    );
    this.apiFunction.addToRolePolicy(
      new PolicyStatement({
        // SES's receipt rule actions take no resource-level permissions.
        actions: ['ses:DescribeReceiptRule', 'ses:UpdateReceiptRule'],
        resources: ['*'],
      }),
    );
    this.apiFunction.addToRolePolicy(
      new PolicyStatement({
        actions: ['route53:ChangeResourceRecordSets'],
        resources: [`arn:${partition}:route53:::hostedzone/${hostedZone.id}`],
      }),
    );
    this.apiFunction.addToRolePolicy(
      new PolicyStatement({
        actions: ['cognito-idp:AdminCreateUser', 'cognito-idp:AdminGetUser'],
        resources: [userPool.userPoolArn],
      }),
    );

    // API Gateway checks the token; the Lambda trusts the claims it forwards.
    this.httpApi = new HttpApi(this, 'HttpApi', {
      defaultAuthorizer: new HttpJwtAuthorizer(
        'Jwt',
        `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`,
        { jwtAudience: [userPoolClient.userPoolClientId] },
      ),
    });
    this.httpApi.addRoutes({
      path: '/api/{proxy+}',
      methods: [HttpMethod.ANY],
      integration: new HttpLambdaIntegration('ApiIntegration', this.apiFunction),
    });
  }
}
