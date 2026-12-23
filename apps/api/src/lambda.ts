import { randomUUID } from 'node:crypto';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Route53Client } from '@aws-sdk/client-route-53';
import { SESClient } from '@aws-sdk/client-ses';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { AwsDomainProvisioner, CognitoUserDirectory } from '@repo/domain-admin';
import { S3SentStorage, SesRawSender } from '@repo/mail-send';
import { DynamoMailStore } from '@repo/mail-store';
import { PendingIndexWriter, S3ObjectStore, type SearchHit } from '@repo/search';
import { handle } from '@hono/aws-lambda';
import { createApp } from './app';
import type { ApiDeps } from './deps';

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const region = required('AWS_REGION');
const bucket = required('MAIL_BUCKET');
const s3 = new S3Client({});
const sesv2 = new SESv2Client({});

const deps: ApiDeps = {
  store: new DynamoMailStore(
    DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    }),
    required('TABLE_NAME'),
  ),
  // API Gateway has already verified the JWT; the claims arrive in the event.
  authenticate: (c) => {
    const claims = (
      c.env as {
        event?: { requestContext?: { authorizer?: { jwt?: { claims?: Record<string, string> } } } };
      }
    )?.event?.requestContext?.authorizer?.jwt?.claims;
    return claims?.sub ? { userId: claims.sub, email: claims.email } : undefined;
  },
  directory: new CognitoUserDirectory(
    new CognitoIdentityProviderClient({}),
    required('USER_POOL_ID'),
  ),
  provisioner: new AwsDomainProvisioner(
    { sesv2, ses: new SESClient({}), route53: new Route53Client({}) },
    {
      region,
      hostedZone: { id: required('HOSTED_ZONE_ID'), name: required('HOSTED_ZONE_NAME') },
      configurationSet: required('CONFIGURATION_SET'),
      ruleSet: required('RULE_SET'),
      rule: required('RULE_NAME'),
      mailFromSubdomain: required('MAIL_FROM_SUBDOMAIN'),
    },
  ),
  files: {
    getObject: async (key) => {
      const { Body } = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!Body) throw new Error(`empty object ${key}`);
      return Buffer.from(await Body.transformToByteArray());
    },
    presignDownload: (key, filename, expiresIn) =>
      getSignedUrl(
        s3,
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
          ResponseContentType: 'application/octet-stream',
        }),
        { expiresIn },
      ),
  },
  sender: new SesRawSender(sesv2, required('CONFIGURATION_SET')),
  sentStorage: new S3SentStorage(s3, bucket),
  index: new PendingIndexWriter(new S3ObjectStore(s3, bucket)),
  // The search Lambda is internal: only this function may invoke it.
  searchClient: {
    search: async (request) => {
      const lambda = new LambdaClient({});
      const response = await lambda.send(
        new InvokeCommand({
          FunctionName: required('SEARCH_FUNCTION'),
          Payload: Buffer.from(JSON.stringify(request)),
        }),
      );
      const body = JSON.parse(Buffer.from(response.Payload ?? []).toString() || 'null') as
        | { hits: SearchHit[] }
        | { error: string }
        | null;
      if (response.FunctionError || !body || !('hits' in body)) {
        throw new Error(`search failed: ${response.FunctionError ?? JSON.stringify(body)}`);
      }
      return body.hits;
    },
  },
  newId: () => randomUUID().replaceAll('-', ''),
};

export const handler = handle(createApp(deps));
