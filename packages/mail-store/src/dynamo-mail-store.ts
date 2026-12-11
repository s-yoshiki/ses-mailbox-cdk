import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { keys } from './keys';
import type { MailStore } from './mail-store';
import type { AddressRoute, Folder, MailboxRecord, Message, Page, ThreadSummary } from './types';

type Item = Record<string, unknown>;

const encodeCursor = (key: Record<string, unknown> | undefined) =>
  key ? Buffer.from(JSON.stringify(key)).toString('base64url') : undefined;
const decodeCursor = (cursor: string | undefined) =>
  cursor ? (JSON.parse(Buffer.from(cursor, 'base64url').toString()) as Item) : undefined;

const toMessage = (item: Item): Message => {
  const { pk: _pk, sk: _sk, folderKey: _folderKey, ...message } = item;
  return message as Message;
};

export class DynamoMailStore implements MailStore {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly table: string,
  ) {}

  async resolveAddress(lookupKeys: string[]): Promise<AddressRoute | undefined> {
    for (const address of lookupKeys) {
      const { Item } = await this.db.send(
        new GetCommand({ TableName: this.table, Key: keys.address(address) }),
      );
      if (Item) return { tenantId: Item.tenantId as string, mailboxId: Item.mailboxId as string };
    }
    return undefined;
  }

  async putMailbox(mailbox: MailboxRecord): Promise<void> {
    await this.db.send(
      new PutCommand({
        TableName: this.table,
        Item: { ...keys.mailbox(mailbox.tenantId, mailbox.mailboxId), ...mailbox },
      }),
    );
    // Each address the mailbox answers to points back at it.
    for (const address of [mailbox.address, ...mailbox.aliases]) {
      await this.db.send(
        new PutCommand({
          TableName: this.table,
          Item: {
            ...keys.address(address.toLowerCase()),
            tenantId: mailbox.tenantId,
            mailboxId: mailbox.mailboxId,
          },
        }),
      );
    }
  }

  async getMailbox(tenantId: string, mailboxId: string): Promise<MailboxRecord | undefined> {
    const { Item } = await this.db.send(
      new GetCommand({ TableName: this.table, Key: keys.mailbox(tenantId, mailboxId) }),
    );
    return Item as MailboxRecord | undefined;
  }

  async putMessage(message: Message): Promise<boolean> {
    try {
      await this.db.send(
        new PutCommand({
          TableName: this.table,
          Item: {
            ...keys.message(message.mailboxId, message.receivedAt, message.messageKey),
            folderKey: keys.folder(message.mailboxId, message.folder),
            ...message,
          },
          ConditionExpression: 'attribute_not_exists(pk)',
        }),
      );
      return true;
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  }

  async getMessage(mailboxId: string, receivedAt: string, messageKey: string) {
    const { Item } = await this.db.send(
      new GetCommand({
        TableName: this.table,
        Key: keys.message(mailboxId, receivedAt, messageKey),
      }),
    );
    return Item ? toMessage(Item) : undefined;
  }

  async listMessages(
    mailboxId: string,
    folder: Folder,
    { limit = 50, cursor }: { limit?: number; cursor?: string | undefined } = {},
  ): Promise<Page<Message>> {
    const result = await this.db.send(
      new QueryCommand({
        TableName: this.table,
        IndexName: 'FlagIndex',
        KeyConditionExpression: 'folderKey = :folder',
        ExpressionAttributeValues: { ':folder': keys.folder(mailboxId, folder) },
        ScanIndexForward: false,
        Limit: limit,
        ExclusiveStartKey: decodeCursor(cursor),
      }),
    );
    return {
      items: (result.Items ?? []).map(toMessage),
      nextCursor: encodeCursor(result.LastEvaluatedKey),
    };
  }

  async touchThread(message: Message): Promise<void> {
    await this.db.send(
      new UpdateCommand({
        TableName: this.table,
        Key: keys.thread(message.mailboxId, message.threadId),
        UpdateExpression:
          'SET threadId = :id, subject = if_not_exists(subject, :subject), lastAt = :at ADD #count :one, unread :unread',
        ExpressionAttributeNames: { '#count': 'count' },
        ExpressionAttributeValues: {
          ':id': message.threadId,
          ':subject': message.subject,
          ':at': message.receivedAt,
          ':one': 1,
          ':unread': message.read ? 0 : 1,
        },
      }),
    );
  }

  async getThread(mailboxId: string, threadId: string): Promise<ThreadSummary | undefined> {
    const { Item } = await this.db.send(
      new GetCommand({ TableName: this.table, Key: keys.thread(mailboxId, threadId) }),
    );
    return Item as ThreadSummary | undefined;
  }

  async listThread(mailboxId: string, threadId: string): Promise<Message[]> {
    const result = await this.db.send(
      new QueryCommand({
        TableName: this.table,
        IndexName: 'ThreadIndex',
        KeyConditionExpression: 'threadId = :thread',
        FilterExpression: 'mailboxId = :mailbox',
        ExpressionAttributeValues: { ':thread': threadId, ':mailbox': mailboxId },
      }),
    );
    return (result.Items ?? []).map(toMessage);
  }
}
