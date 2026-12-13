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

/** An in-memory `MailStore` that behaves like the DynamoDB one, for tests of the apps. */
export class MemoryMailStore implements MailStore {
  readonly mailboxes = new Map<string, MailboxRecord>();
  readonly routes = new Map<string, AddressRoute>();
  readonly messages = new Map<string, Message>();
  readonly threads = new Map<string, ThreadSummary>();
  readonly suppressions = new Map<string, Suppression>();
  readonly audit: AuditEntry[] = [];
  readonly sent = new Map<string, SentRef>();
  readonly tenants = new Map<string, Tenant>();
  readonly members = new Map<string, Member>();
  readonly domains = new Map<string, DomainRecord>();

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

  async listSuppressions(tenantId: string) {
    return [...this.suppressions.values()].filter((entry) => entry.tenantId === tenantId);
  }

  async putAudit(entry: AuditEntry) {
    this.audit.push(entry);
  }

  async listAudit(tenantId: string, options: { limit?: number } = {}) {
    return this.audit
      .filter((entry) => entry.tenantId === tenantId)
      .toSorted((a, b) => b.at.localeCompare(a.at))
      .slice(0, options.limit ?? 100);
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

  async putTenant(tenant: Tenant) {
    this.tenants.set(tenant.tenantId, tenant);
  }

  async getTenant(tenantId: string) {
    return this.tenants.get(tenantId);
  }

  async putMember(member: Member) {
    this.members.set(`${member.tenantId}/${member.userId}`, member);
  }

  async getMember(tenantId: string, userId: string) {
    return this.members.get(`${tenantId}/${userId}`);
  }

  async listMembers(tenantId: string) {
    return [...this.members.values()].filter((member) => member.tenantId === tenantId);
  }

  async listMembershipsOfUser(userId: string) {
    return [...this.members.values()].filter((member) => member.userId === userId);
  }

  async removeMember(tenantId: string, userId: string) {
    this.members.delete(`${tenantId}/${userId}`);
  }

  async claimDomain(domain: DomainRecord) {
    if ([...this.domains.values()].some((entry) => entry.domain === domain.domain)) return false;
    this.domains.set(`${domain.tenantId}/${domain.domain}`, domain);
    return true;
  }

  async getDomain(tenantId: string, domain: string) {
    return this.domains.get(`${tenantId}/${domain}`);
  }

  async listDomains(tenantId: string) {
    return [...this.domains.values()].filter((entry) => entry.tenantId === tenantId);
  }

  async findDomainOwner(domain: string) {
    return [...this.domains.values()].find((entry) => entry.domain === domain)?.tenantId;
  }

  async setDomainStatus(tenantId: string, domain: string, status: DomainRecord['status']) {
    const entry = this.domains.get(`${tenantId}/${domain}`);
    if (entry) this.domains.set(`${tenantId}/${domain}`, { ...entry, status });
  }

  async listMailboxes(tenantId: string) {
    return [...this.mailboxes.values()].filter((mailbox) => mailbox.tenantId === tenantId);
  }

  async updateMessage(
    mailboxId: string,
    receivedAt: string,
    messageKey: string,
    patch: MessagePatch,
  ) {
    const key = `${mailboxId}/${receivedAt}/${messageKey}`;
    const message = this.messages.get(key);
    if (!message) return undefined;
    const updated = {
      ...message,
      ...(patch.read === undefined ? {} : { read: patch.read }),
      ...(patch.starred === undefined ? {} : { starred: patch.starred }),
      ...(patch.folder === undefined ? {} : { folder: patch.folder }),
      ...(patch.labels === undefined ? {} : { labels: patch.labels }),
    };
    this.messages.set(key, updated);
    const thread = this.threads.get(`${mailboxId}/${message.threadId}`);
    if (thread && patch.read !== undefined && patch.read !== message.read) {
      this.threads.set(`${mailboxId}/${message.threadId}`, {
        ...thread,
        unread: Math.max(0, thread.unread + (patch.read ? -1 : 1)),
      });
    }
    return updated;
  }
}
