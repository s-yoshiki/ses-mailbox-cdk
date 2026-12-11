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
  deliveryStatus?: string | undefined;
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
