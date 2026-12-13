import { S3Client } from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { DynamoMailStore } from '@repo/mail-store';
import { createHandler } from './handler';
import { S3Storage } from './s3-storage';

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
  storage: new S3Storage(new S3Client({}), required('MAIL_BUCKET')),
});
