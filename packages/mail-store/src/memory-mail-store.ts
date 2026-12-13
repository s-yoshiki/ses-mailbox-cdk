import type { MailStore } from './mail-store';
import type {
  AddressRoute,
  DeliveryStatus,
  Folder,
  MailboxRecord,
  Message,
  Page,
  SentRef,
  Suppression,
  ThreadSummary,
} from './types';

/** An in-memory `MailStore` that behaves like the DynamoDB one, for tests of the apps. */
export class MemoryMailStore implements MailStore {
  readonly mailboxes = new Map<string, MailboxRecord>();
  readonly routes = new Map<string, AddressRoute>();
  readonly messages = new Map<string, Message>();
  readonly threads = new Map<string, ThreadSummary>();
  readonly suppressions = new Map<string, Suppression>();
  readonly sent = new Map<string, SentRef>();

  async resolveAddress(lookupKeys: string[]) {
    for (const key of lookupKeys) {
      const route = this.routes.get(key);
      if (route) return route;
    }
    return undefined;
  }

  async putMailbox(mailbox: MailboxRecord) {
    this.mailboxes.set(`${mailbox.tenantId}/${mailbox.mailboxId}`, mailbox);
    for (const address of [mailbox.address, ...mailbox.aliases]) {
      this.routes.set(address.toLowerCase(), {
        tenantId: mailbox.tenantId,
        mailboxId: mailbox.mailboxId,
      });
    }
  }

  async getMailbox(tenantId: string, mailboxId: string) {
    return this.mailboxes.get(`${tenantId}/${mailboxId}`);
  }

  async putMessage(message: Message) {
    const key = `${message.mailboxId}/${message.receivedAt}/${message.messageKey}`;
    if (this.messages.has(key)) return false;
    this.messages.set(key, message);
    return true;
  }

  async getMessage(mailboxId: string, receivedAt: string, messageKey: string) {
    return this.messages.get(`${mailboxId}/${receivedAt}/${messageKey}`);
  }

  async listMessages(
    mailboxId: string,
    folder: Folder,
    { limit = 50, cursor }: { limit?: number; cursor?: string | undefined } = {},
  ): Promise<Page<Message>> {
    const all = [...this.messages.values()]
      .filter((message) => message.mailboxId === mailboxId && message.folder === folder)
      .toSorted((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    const start = cursor ? Number(cursor) : 0;
    const items = all.slice(start, start + limit);
    return { items, nextCursor: start + limit < all.length ? String(start + limit) : undefined };
  }

  async touchThread(message: Message) {
    const key = `${message.mailboxId}/${message.threadId}`;
    const current = this.threads.get(key);
    this.threads.set(key, {
      threadId: message.threadId,
      subject: current?.subject ?? message.subject,
      lastAt: message.receivedAt,
      count: (current?.count ?? 0) + 1,
      unread: (current?.unread ?? 0) + (message.read ? 0 : 1),
    });
  }

  async getThread(mailboxId: string, threadId: string): Promise<ThreadSummary | undefined> {
    return this.threads.get(`${mailboxId}/${threadId}`);
  }

  async listThread(mailboxId: string, threadId: string) {
    return [...this.messages.values()].filter(
      (message) => message.mailboxId === mailboxId && message.threadId === threadId,
    );
  }

  async putSuppression(suppression: Suppression) {
    const key = `${suppression.tenantId}/${suppression.address}`;
    if (!this.suppressions.has(key)) this.suppressions.set(key, suppression);
  }

  async findSuppressed(tenantId: string, addresses: string[]) {
    return [...new Set(addresses)].filter((address) =>
      this.suppressions.has(`${tenantId}/${address}`),
    );
  }

  async removeSuppression(tenantId: string, address: string) {
    this.suppressions.delete(`${tenantId}/${address}`);
  }

  async linkSent(sesMessageId: string, ref: SentRef) {
    this.sent.set(sesMessageId, ref);
  }

  async findSent(sesMessageId: string) {
    return this.sent.get(sesMessageId);
  }

  async setDeliveryStatus(ref: SentRef, status: DeliveryStatus) {
    const key = `${ref.mailboxId}/${ref.receivedAt}/${ref.messageKey}`;
    const message = this.messages.get(key);
    if (!message) throw new Error('no such message');
    this.messages.set(key, { ...message, deliveryStatus: status });
  }
}
