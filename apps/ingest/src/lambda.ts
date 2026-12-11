import { S3Client } from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { DynamoMailStore } from '@repo/mail-store';
import { PendingIndexWriter, S3ObjectStore } from '@repo/search';
import { createHandler } from './handler';
import { S3Storage } from './s3-storage';

const s3 = new S3Client({});

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

export const handler = createHandler({
  store: new DynamoMailStore(
    DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    }),
    required('TABLE_NAME'),
  ),
  storage: new S3Storage(s3, required('MAIL_BUCKET')),
  index: new PendingIndexWriter(new S3ObjectStore(s3, required('MAIL_BUCKET'))),
});
