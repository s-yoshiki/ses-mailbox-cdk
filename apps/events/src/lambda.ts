import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { DynamoMailStore } from '@repo/mail-store';
import { createHandler } from './handler';

const table = process.env.TABLE_NAME;
if (!table) throw new Error('TABLE_NAME is not set');

export const handler = createHandler({
  store: new DynamoMailStore(
    DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    }),
    table,
  ),
});
