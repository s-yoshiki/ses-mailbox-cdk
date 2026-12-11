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

/** What the apps need from storage. `DynamoMailStore` is the real one; `MemoryMailStore` serves tests. */
export interface MailStore {
  /** Finds where mail for an address goes, trying the given keys in order (see `addressLookupKeys`). */
  resolveAddress(lookupKeys: string[]): Promise<AddressRoute | undefined>;
  putMailbox(mailbox: MailboxRecord): Promise<void>;
  getMailbox(tenantId: string, mailboxId: string): Promise<MailboxRecord | undefined>;
  /** Stores a message once. Returns false when the same `messageKey` was already stored (a retry). */
  putMessage(message: Message): Promise<boolean>;
  getMessage(
    mailboxId: string,
    receivedAt: string,
    messageKey: string,
  ): Promise<Message | undefined>;
  listMessages(
    mailboxId: string,
    folder: Folder,
    options?: { limit?: number; cursor?: string | undefined },
  ): Promise<Page<Message>>;
  /** Records a message in its thread (count, last time, unread). Call once per stored message. */
  touchThread(message: Message): Promise<void>;
  listThread(mailboxId: string, threadId: string): Promise<Message[]>;
  getThread(mailboxId: string, threadId: string): Promise<ThreadSummary | undefined>;

  /** Adds an address to the tenant's suppression list. Keeps the first entry for an address. */
  putSuppression(suppression: Suppression): Promise<void>;
  /** Which of the addresses the tenant must not send to. */
  findSuppressed(tenantId: string, addresses: string[]): Promise<string[]>;
  removeSuppression(tenantId: string, address: string): Promise<void>;
  /** Remembers which message SES's ID belongs to, so a delivery event can find it. */
  linkSent(sesMessageId: string, ref: SentRef): Promise<void>;
  findSent(sesMessageId: string): Promise<SentRef | undefined>;
  setDeliveryStatus(ref: SentRef & { mailboxId: string }, status: DeliveryStatus): Promise<void>;
}
