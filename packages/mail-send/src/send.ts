import { normalizeAddress, threadIdOf } from '@repo/mail-core';
import type { MailStore, Message } from '@repo/mail-store';
import type { SearchIndexWriter } from '@repo/search';
import { composeMime, newMessageId, type Draft } from './compose';

/** The part of SES the sender needs. */
export interface RawSender {
  /** Sends the MIME to the destination addresses, returns SES's message ID. */
  sendRaw(raw: Buffer, destination: string[]): Promise<string>;
}

export interface SentStorage {
  putSent(key: string, raw: Buffer): Promise<void>;
}

export class AllRecipientsSuppressedError extends Error {
  constructor(readonly suppressed: string[]) {
    super('every recipient is on the suppression list');
  }
}

export type SendResult = {
  messageKey: string;
  rfcMessageId: string;
  threadId: string;
  /** When the message was recorded; with `messageKey` it addresses the message. */
  receivedAt: string;
  /** Recipients left out because they bounced or complained before. */
  skipped: string[];
};

/**
 * Sends a mail from a mailbox and records it in the Sent folder. The record is written first, as
 * `sending`, so that a delivery event can never arrive for a message that is not there; if SES
 * refuses the mail the record becomes `failed`.
 */
export async function sendMail(
  input: { tenantId: string; mailboxId: string; draft: Draft; now?: Date },
  deps: {
    store: MailStore;
    sender: RawSender;
    storage: SentStorage;
    index?: SearchIndexWriter | undefined;
    id?: () => string;
  },
): Promise<SendResult> {
  const { tenantId, mailboxId, draft } = input;
  const { store, sender, storage } = deps;

  const recipients = [...draft.to, ...(draft.cc ?? []), ...(draft.bcc ?? [])].map((entry) =>
    normalizeAddress(entry.address),
  );
  if (recipients.length === 0) throw new Error('no recipients');
  const suppressed = await store.findSuppressed(tenantId, recipients);
  const allowed = [...new Set(recipients)].filter((address) => !suppressed.includes(address));
  if (allowed.length === 0) throw new AllRecipientsSuppressedError(suppressed);

  const rfcMessageId = newMessageId(draft.from.address);
  const messageKey = deps.id?.() ?? rfcMessageId.slice(1, rfcMessageId.indexOf('@'));
  const raw = await composeMime(draft, rfcMessageId);
  const references = [...(draft.references ?? []), ...(draft.inReplyTo ? [draft.inReplyTo] : [])];
  const threadId = threadIdOf({ messageId: rfcMessageId, inReplyTo: draft.inReplyTo, references });
  const receivedAt = (input.now ?? new Date()).toISOString();

  const rawKey = `sent/${tenantId}/${mailboxId}/${messageKey}`;
  await storage.putSent(rawKey, raw);

  const message: Message = {
    tenantId,
    mailboxId,
    messageKey,
    rfcMessageId,
    threadId,
    folder: 'sent',
    receivedAt,
    subject: draft.subject,
    from: { name: draft.from.name ?? '', address: normalizeAddress(draft.from.address) },
    to: draft.to.map((entry) => ({
      name: entry.name ?? '',
      address: normalizeAddress(entry.address),
    })),
    cc: (draft.cc ?? []).map((entry) => ({
      name: entry.name ?? '',
      address: normalizeAddress(entry.address),
    })),
    snippet: draft.text.replace(/\s+/g, ' ').trim().slice(0, 140),
    read: true,
    starred: false,
    labels: [],
    attachments: [],
    rawKey,
    deliveryStatus: 'sending',
  };
  await store.putMessage(message);
  await store.touchThread(message);
  await deps.index?.add({
    tenantId,
    mailboxId,
    messageKey,
    receivedAt,
    fromAddress: message.from?.address ?? '',
    fromName: message.from?.name ?? '',
    to: [...draft.to, ...(draft.cc ?? [])].map((entry) => entry.address).join(', '),
    subject: draft.subject,
    body: draft.text,
    attachmentNames: (draft.attachments ?? []).map((attachment) => attachment.filename).join('\n'),
    hasAttachment: (draft.attachments ?? []).length > 0,
  });

  try {
    const sesMessageId = await sender.sendRaw(raw, allowed);
    await store.linkSent(sesMessageId, { tenantId, mailboxId, receivedAt, messageKey });
  } catch (error) {
    await store.setDeliveryStatus({ tenantId, mailboxId, receivedAt, messageKey }, 'failed');
    throw error;
  }
  return { messageKey, rfcMessageId, threadId, receivedAt, skipped: suppressed };
}
