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
  listSuppressions(tenantId: string): Promise<Suppression[]>;
  /** Appends to the tenant's audit log. */
  putAudit(entry: AuditEntry): Promise<void>;
  /** The newest entries first. */
  listAudit(tenantId: string, options?: { limit?: number }): Promise<AuditEntry[]>;
  /** Remembers which message SES's ID belongs to, so a delivery event can find it. */
  linkSent(sesMessageId: string, ref: SentRef): Promise<void>;
  findSent(sesMessageId: string): Promise<SentRef | undefined>;
  setDeliveryStatus(ref: SentRef & { mailboxId: string }, status: DeliveryStatus): Promise<void>;

  putTenant(tenant: Tenant): Promise<void>;
  getTenant(tenantId: string): Promise<Tenant | undefined>;

  /** Adds or changes a member. Writes both the tenant's list and the user's list of tenants. */
  putMember(member: Member): Promise<void>;
  getMember(tenantId: string, userId: string): Promise<Member | undefined>;
  listMembers(tenantId: string): Promise<Member[]>;
  /** The tenants a user belongs to, with the user's role in each. */
  listMembershipsOfUser(userId: string): Promise<Member[]>;
  removeMember(tenantId: string, userId: string): Promise<void>;

  /** Gives a domain to a tenant. False when another tenant (or this one) already has it. */
  claimDomain(domain: DomainRecord): Promise<boolean>;
  getDomain(tenantId: string, domain: string): Promise<DomainRecord | undefined>;
  listDomains(tenantId: string): Promise<DomainRecord[]>;
  /** Which tenant owns a domain, or none. */
  findDomainOwner(domain: string): Promise<string | undefined>;
  setDomainStatus(tenantId: string, domain: string, status: DomainRecord['status']): Promise<void>;

  listMailboxes(tenantId: string): Promise<MailboxRecord[]>;
  /** Changes flags, folder or labels of a message and keeps the thread's unread count right. */
  updateMessage(
    mailboxId: string,
    receivedAt: string,
    messageKey: string,
    patch: MessagePatch,
  ): Promise<Message | undefined>;
}
