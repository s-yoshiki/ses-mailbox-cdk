import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { DynamoMailStore } from './dynamo-mail-store';
import type { Message } from './types';

const message: Message = {
  tenantId: 't1',
  mailboxId: 'm1',
  messageKey: 'ses1',
  rfcMessageId: '<a@b>',
  threadId: 'th',
  folder: 'inbox',
  receivedAt: '2026-12-01T00:00:00.000Z',
  subject: 's',
  to: [],
  cc: [],
  snippet: '',
  read: false,
  starred: false,
  labels: [],
  attachments: [],
  rawKey: 'raw/ses1',
};

const clientThat = (send: (command: { constructor: { name: string }; input: any }) => unknown) =>
  ({ send: async (command: never) => send(command) }) as unknown as DynamoDBDocumentClient;

describe('DynamoMailStore', () => {
  it('stores a message with its folder key, only once', async () => {
    const sent: any[] = [];
    const store = new DynamoMailStore(
      clientThat((command) => {
        sent.push(command.input);
        return {};
      }),
      'table',
    );
    expect(await store.putMessage(message)).toBe(true);
    expect(sent[0]).toMatchObject({
      TableName: 'table',
      ConditionExpression: 'attribute_not_exists(pk)',
      Item: {
        pk: 'MBX#m1',
        sk: 'MSG#2026-12-01T00:00:00.000Z#ses1',
        folderKey: 'MBX#m1#inbox',
        threadId: 'th',
      },
    });
  });

  it('reports a retry as already stored', async () => {
    const store = new DynamoMailStore(
      clientThat(() => {
        throw new ConditionalCheckFailedException({ message: 'x', $metadata: {} });
      }),
      'table',
    );
    expect(await store.putMessage(message)).toBe(false);
  });

  it('tries each lookup key until one resolves', async () => {
    const asked: string[] = [];
    const store = new DynamoMailStore(
      clientThat((command) => {
        asked.push(command.input.Key.pk);
        return command.input.Key.pk === 'ADDR#*@d.com'
          ? { Item: { tenantId: 't', mailboxId: 'm' } }
          : {};
      }),
      'table',
    );
    expect(await store.resolveAddress(['a@d.com', '*@d.com'])).toEqual({
      tenantId: 't',
      mailboxId: 'm',
    });
    expect(asked).toEqual(['ADDR#a@d.com', 'ADDR#*@d.com']);
  });
});
