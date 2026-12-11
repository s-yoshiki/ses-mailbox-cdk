import { Duration, Stack, type StackProps } from 'aws-cdk-lib';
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
export function appFunction(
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
};

/** The queue-driven Lambdas: `ingest` stores each received mail, `events` applies delivery events. */
export class BackendStack extends Stack {
  readonly ingestFunction: NodejsFunction;
  readonly eventsFunction: NodejsFunction;

  constructor(
    scope: Construct,
    id: string,
    { table, mailBucket, key, ingestQueue, eventsQueue, ...props }: BackendStackProps,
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
  }
}
