import { Duration, Size, Stack, type StackProps } from 'aws-cdk-lib';
import { HttpApi, HttpMethod } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import type { IUserPool, IUserPoolClient } from 'aws-cdk-lib/aws-cognito';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { IKey } from 'aws-cdk-lib/aws-kms';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { Architecture, Code, Function as LambdaFunction_, Runtime } from 'aws-cdk-lib/aws-lambda';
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
  /** The built search Lambda (`apps/search/dist`). Without it search is left out. */
  searchCode?: Code | undefined;
};

/** The queue-driven Lambdas: `ingest` stores each received mail, `events` applies delivery events. */
export class BackendStack extends Stack {
  readonly ingestFunction: NodejsFunction;
  readonly eventsFunction: NodejsFunction;
  readonly apiFunction: NodejsFunction;
  readonly searchFunction: LambdaFunction_ | undefined;
  readonly indexerFunction: LambdaFunction_ | undefined;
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
      searchCode,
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
    mailBucket.grantPut(this.ingestFunction, 'search/pending/*');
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

    // Search: DuckDB over Parquet in S3. One Lambda answers queries (only the API may call it),
    // another turns the pending documents into Parquet every few minutes.
    if (searchCode) {
      const searchFunction = (name: string, handler: string, timeout: Duration) =>
        new LambdaFunction_(this, name, {
          code: searchCode,
          handler: `lambda.${handler}`,
          runtime: Runtime.NODEJS_22_X,
          architecture: Architecture.ARM_64,
          memorySize: 1769,
          ephemeralStorageSize: Size.gibibytes(1),
          timeout,
          environment: { NODE_OPTIONS: '--enable-source-maps', MAIL_BUCKET: mailBucket.bucketName },
          logRetention: RetentionDays.ONE_MONTH,
        });
      this.searchFunction = searchFunction('Search', 'searchHandler', Duration.seconds(25));
      mailBucket.grantRead(this.searchFunction, 'search/data/*');
      key.grantDecrypt(this.searchFunction);

      this.indexerFunction = searchFunction('Indexer', 'indexerHandler', Duration.minutes(4));
      mailBucket.grantRead(this.indexerFunction, 'search/*');
      mailBucket.grantPut(this.indexerFunction, 'search/data/*');
      mailBucket.grantDelete(this.indexerFunction, 'search/*');
      key.grantEncryptDecrypt(this.indexerFunction);
      new Rule(this, 'IndexerSchedule', {
        schedule: Schedule.rate(Duration.minutes(5)),
        targets: [new LambdaFunction(this.indexerFunction, { retryAttempts: 0 })],
      });
    } else {
      this.searchFunction = undefined;
      this.indexerFunction = undefined;
    }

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
        ...(this.searchFunction ? { SEARCH_FUNCTION: this.searchFunction.functionName } : {}),
      },
    });
    this.searchFunction?.grantInvoke(this.apiFunction);
    table.grantReadWriteData(this.apiFunction);
    mailBucket.grantRead(this.apiFunction, 'raw/*');
    mailBucket.grantRead(this.apiFunction, 'attachments/*');
    mailBucket.grantReadWrite(this.apiFunction, 'sent/*');
    mailBucket.grantPut(this.apiFunction, 'search/pending/*');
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
