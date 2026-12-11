import { randomUUID } from 'node:crypto';
import {
  ConditionalCheckFailedException,
  TransactionCanceledException,
} from '@aws-sdk/client-dynamodb';
import {
  BatchGetCommand,
  TransactWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { keys } from './keys';
import type { MailStore } from './mail-store';
import type {
  AddressRoute,
  DeliveryStatus,
  DomainRecord,
  Folder,
  MailboxRecord,
  Member,
  Message,
  MessagePatch,
  Page,
  SentRef,
  AuditEntry,
  Suppression,
  Tenant,
  ThreadSummary,
} from './types';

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

  async putSuppression(suppression: Suppression): Promise<void> {
    try {
      await this.db.send(
        new PutCommand({
          TableName: this.table,
          Item: { ...keys.suppression(suppression.tenantId, suppression.address), ...suppression },
          ConditionExpression: 'attribute_not_exists(pk)',
        }),
      );
    } catch (error) {
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
    }
  }

  async findSuppressed(tenantId: string, addresses: string[]): Promise<string[]> {
    const unique = [...new Set(addresses)];
    const found: string[] = [];
    // BatchGet takes at most 100 keys.
    for (let i = 0; i < unique.length; i += 100) {
      const chunk = unique.slice(i, i + 100);
      const { Responses } = await this.db.send(
        new BatchGetCommand({
          RequestItems: {
            [this.table]: { Keys: chunk.map((address) => keys.suppression(tenantId, address)) },
          },
        }),
      );
      for (const item of Responses?.[this.table] ?? []) found.push(item.address as string);
    }
    return found;
  }

  async removeSuppression(tenantId: string, address: string): Promise<void> {
    await this.db.send(
      new DeleteCommand({ TableName: this.table, Key: keys.suppression(tenantId, address) }),
    );
  }

  async listSuppressions(tenantId: string): Promise<Suppression[]> {
    return (await this.queryPrefix(`T#${tenantId}`, 'SUP#')) as Suppression[];
  }

  async putAudit(entry: AuditEntry): Promise<void> {
    await this.db.send(
      new PutCommand({
        TableName: this.table,
        Item: {
          ...keys.audit(entry.tenantId, entry.at.slice(0, 7), entry.at, randomUUID()),
          ...entry,
          expiresAt: Math.floor(Date.parse(entry.at) / 1000) + 400 * 24 * 3600,
        },
      }),
    );
  }

  async listAudit(tenantId: string, options: { limit?: number } = {}): Promise<AuditEntry[]> {
    const limit = options.limit ?? 100;
    const found: AuditEntry[] = [];
    // Newest month first; stop at the limit, or after a year with nothing more.
    const month = new Date();
    for (let back = 0; back < 13 && found.length < limit; back += 1) {
      const key = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - back, 1))
        .toISOString()
        .slice(0, 7);
      const result = await this.db.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'pk = :pk',
          ExpressionAttributeValues: { ':pk': `AUD#${tenantId}#${key}` },
          ScanIndexForward: false,
          Limit: limit - found.length,
        }),
      );
      for (const item of result.Items ?? []) {
        found.push({
          tenantId: item.tenantId as string,
          at: item.at as string,
          userId: item.userId as string,
          email: item.email as string,
          action: item.action as AuditEntry['action'],
          target: item.target as string | undefined,
          mailboxId: item.mailboxId as string | undefined,
        });
      }
    }
    return found;
  }

  async linkSent(sesMessageId: string, ref: SentRef): Promise<void> {
    await this.db.send(
      new PutCommand({
        TableName: this.table,
        // Delivery events stop mattering after a while.
        Item: {
          ...keys.sent(sesMessageId),
          ...ref,
          expiresAt: Math.floor(Date.now() / 1000) + 90 * 24 * 3600,
        },
      }),
    );
  }

  async findSent(sesMessageId: string): Promise<SentRef | undefined> {
    const { Item } = await this.db.send(
      new GetCommand({ TableName: this.table, Key: keys.sent(sesMessageId) }),
    );
    return Item
      ? {
          tenantId: Item.tenantId as string,
          mailboxId: Item.mailboxId as string,
          receivedAt: Item.receivedAt as string,
          messageKey: Item.messageKey as string,
        }
      : undefined;
  }

  async setDeliveryStatus(ref: SentRef, status: DeliveryStatus): Promise<void> {
    await this.db.send(
      new UpdateCommand({
        TableName: this.table,
        Key: keys.message(ref.mailboxId, ref.receivedAt, ref.messageKey),
        UpdateExpression: 'SET deliveryStatus = :status',
        ConditionExpression: 'attribute_exists(pk)',
        ExpressionAttributeValues: { ':status': status },
      }),
    );
  }

  async putTenant(tenant: Tenant): Promise<void> {
    await this.db.send(
      new PutCommand({
        TableName: this.table,
        Item: { ...keys.tenant(tenant.tenantId), ...tenant },
      }),
    );
  }

  async getTenant(tenantId: string): Promise<Tenant | undefined> {
    const { Item } = await this.db.send(
      new GetCommand({ TableName: this.table, Key: keys.tenant(tenantId) }),
    );
    return Item as Tenant | undefined;
  }

  async putMember(member: Member): Promise<void> {
    await this.db.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: this.table,
              Item: { ...keys.member(member.tenantId, member.userId), ...member },
            },
          },
          {
            Put: {
              TableName: this.table,
              Item: { ...keys.userTenant(member.userId, member.tenantId), ...member },
            },
          },
        ],
      }),
    );
  }

  async getMember(tenantId: string, userId: string): Promise<Member | undefined> {
    const { Item } = await this.db.send(
      new GetCommand({ TableName: this.table, Key: keys.member(tenantId, userId) }),
    );
    return Item ? toMember(Item) : undefined;
  }

  async listMembers(tenantId: string): Promise<Member[]> {
    return (await this.queryPrefix(`T#${tenantId}`, 'USER#')).map(toMember);
  }

  async listMembershipsOfUser(userId: string): Promise<Member[]> {
    return (await this.queryPrefix(`USER#${userId}`, 'T#')).map(toMember);
  }

  async removeMember(tenantId: string, userId: string): Promise<void> {
    await this.db.send(
      new TransactWriteCommand({
        TransactItems: [
          { Delete: { TableName: this.table, Key: keys.member(tenantId, userId) } },
          { Delete: { TableName: this.table, Key: keys.userTenant(userId, tenantId) } },
        ],
      }),
    );
  }

  async claimDomain(domain: DomainRecord): Promise<boolean> {
    try {
      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: this.table,
                Item: { ...keys.domainOwner(domain.domain), tenantId: domain.tenantId },
                ConditionExpression: 'attribute_not_exists(pk)',
              },
            },
            {
              Put: {
                TableName: this.table,
                Item: { ...keys.domain(domain.tenantId, domain.domain), ...domain },
              },
            },
          ],
        }),
      );
      return true;
    } catch (error) {
      if (error instanceof TransactionCanceledException) return false;
      throw error;
    }
  }

  async getDomain(tenantId: string, domain: string): Promise<DomainRecord | undefined> {
    const { Item } = await this.db.send(
      new GetCommand({ TableName: this.table, Key: keys.domain(tenantId, domain) }),
    );
    return Item as DomainRecord | undefined;
  }

  async listDomains(tenantId: string): Promise<DomainRecord[]> {
    return (await this.queryPrefix(`T#${tenantId}`, 'DOMAIN#')) as DomainRecord[];
  }

  async findDomainOwner(domain: string): Promise<string | undefined> {
    const { Item } = await this.db.send(
      new GetCommand({ TableName: this.table, Key: keys.domainOwner(domain) }),
    );
    return Item?.tenantId as string | undefined;
  }

  async setDomainStatus(tenantId: string, domain: string, status: DomainRecord['status']) {
    await this.db.send(
      new UpdateCommand({
        TableName: this.table,
        Key: keys.domain(tenantId, domain),
        UpdateExpression: 'SET #status = :status',
        ConditionExpression: 'attribute_exists(pk)',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':status': status },
      }),
    );
  }

  async listMailboxes(tenantId: string): Promise<MailboxRecord[]> {
    return (await this.queryPrefix(`T#${tenantId}`, 'MBX#')) as MailboxRecord[];
  }

  async updateMessage(
    mailboxId: string,
    receivedAt: string,
    messageKey: string,
    patch: MessagePatch,
  ): Promise<Message | undefined> {
    const current = await this.getMessage(mailboxId, receivedAt, messageKey);
    if (!current) return undefined;

    const sets: string[] = [];
    const values: Record<string, unknown> = {};
    const names: Record<string, string> = {};
    const set = (field: string, value: unknown) => {
      sets.push(`#${field} = :${field}`);
      names[`#${field}`] = field;
      values[`:${field}`] = value;
    };
    if (patch.read !== undefined) set('read', patch.read);
    if (patch.starred !== undefined) set('starred', patch.starred);
    if (patch.labels !== undefined) set('labels', patch.labels);
    if (patch.folder !== undefined) {
      set('folder', patch.folder);
      set('folderKey', keys.folder(mailboxId, patch.folder));
    }
    if (sets.length === 0) return current;

    await this.db.send(
      new UpdateCommand({
        TableName: this.table,
        Key: keys.message(mailboxId, receivedAt, messageKey),
        UpdateExpression: `SET ${sets.join(', ')}`,
        ConditionExpression: 'attribute_exists(pk)',
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
      }),
    );
    if (patch.read !== undefined && patch.read !== current.read) {
      await this.db.send(
        new UpdateCommand({
          TableName: this.table,
          Key: keys.thread(mailboxId, current.threadId),
          UpdateExpression: 'ADD unread :delta',
          ExpressionAttributeValues: { ':delta': patch.read ? -1 : 1 },
        }),
      );
    }
    return { ...current, ...patch, labels: patch.labels ?? current.labels } as Message;
  }

  private async queryPrefix(pk: string, prefix: string): Promise<Item[]> {
    const items: Item[] = [];
    let ExclusiveStartKey: Item | undefined;
    do {
      const result = await this.db.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
          ExpressionAttributeValues: { ':pk': pk, ':prefix': prefix },
          ExclusiveStartKey,
        }),
      );
      items.push(...(result.Items ?? []));
      ExclusiveStartKey = result.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }
}

const toMember = (item: Item): Member => ({
  tenantId: item.tenantId as string,
  userId: item.userId as string,
  email: item.email as string,
  role: item.role as Member['role'],
  mailboxIds: (item.mailboxIds as string[] | undefined) ?? [],
});
