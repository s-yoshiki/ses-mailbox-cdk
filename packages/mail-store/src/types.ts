export type Folder = 'inbox' | 'junk' | 'trash' | 'sent' | 'draft' | 'archive';

export type Person = { name: string; address: string };

export type AttachmentRef = { key: string; filename: string; contentType: string; size: number };

export type Message = {
  tenantId: string;
  mailboxId: string;
  /** The SES message ID for a received mail, a generated one for a sent mail. The idempotency key. */
  messageKey: string;
  rfcMessageId: string;
  threadId: string;
  folder: Folder;
  /** ISO timestamp. Sorts the list. */
  receivedAt: string;
  subject: string;
  from?: Person | undefined;
  to: Person[];
  cc: Person[];
  snippet: string;
  read: boolean;
  starred: boolean;
  labels: string[];
  attachments: AttachmentRef[];
  /** Where the raw MIME is in the mail bucket. */
  rawKey: string;
  /** SES's verdicts for a received mail. */
  verdicts?: { spf: string; dkim: string; dmarc: string; spam: string; virus: string } | undefined;
  /** For a sent mail: `sending` / `delivered` / `bounced` / `complained` / `rejected`. */
  deliveryStatus?: DeliveryStatus | undefined;
};

export type MailboxRecord = {
  tenantId: string;
  mailboxId: string;
  address: string;
  name: string;
  /** Another address this mailbox also receives (an alias or a catch-all such as `*@domain`). */
  aliases: string[];
};

export type AddressRoute = { tenantId: string; mailboxId: string };

export type ThreadSummary = {
  threadId: string;
  subject: string;
  lastAt: string;
  count: number;
  unread: number;
};

export type Page<T> = { items: T[]; nextCursor?: string | undefined };

export type DeliveryStatus =
  | 'sending'
  | 'delivered'
  | 'delayed'
  | 'rejected'
  | 'bounced'
  | 'complained'
  | 'failed';

export type Suppression = {
  tenantId: string;
  address: string;
  reason: 'bounce' | 'complaint' | 'manual';
  at: string;
};

export type AuditAction =
  | 'message.view'
  | 'message.update'
  | 'message.send'
  | 'attachment.download'
  | 'mailbox.create'
  | 'domain.add'
  | 'member.invite'
  | 'member.remove'
  | 'suppression.remove';

/** Who did what, and when. Kept for a year, then DynamoDB expires it. */
export type AuditEntry = {
  tenantId: string;
  /** ISO time. */
  at: string;
  userId: string;
  email: string;
  action: AuditAction;
  /** What it was done to: a message ID, an address, a user ID. */
  target?: string | undefined;
  mailboxId?: string | undefined;
};

/** Where a sent message lives, found by the ID SES gave it. */
export type SentRef = {
  tenantId: string;
  mailboxId: string;
  receivedAt: string;
  messageKey: string;
};

export type Role = 'owner' | 'admin' | 'member';

export type Tenant = { tenantId: string; name: string; createdAt: string };

export type Member = {
  tenantId: string;
  /** The Cognito `sub`. */
  userId: string;
  email: string;
  role: Role;
  /** The mailboxes a `member` may open. Owners and admins open every mailbox of the tenant. */
  mailboxIds: string[];
};

export type DomainRecord = {
  tenantId: string;
  domain: string;
  status: 'pending' | 'verified' | 'failed';
  createdAt: string;
};

export type MessagePatch = {
  read?: boolean | undefined;
  starred?: boolean | undefined;
  folder?: Folder | undefined;
  labels?: string[] | undefined;
};
