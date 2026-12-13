import {
  addressLookupKeys,
  isJunk,
  parseMime,
  type ParsedMail,
  type SesReceipt,
} from '@repo/mail-core';
import type { AttachmentRef, MailStore, Message } from '@repo/mail-store';
import { toSearchDoc, type SearchIndexWriter } from '@repo/search';

/** The part of S3 the ingest needs. */
export interface RawMailStorage {
  getRaw(bucket: string, key: string): Promise<Buffer>;
  putAttachment(key: string, content: Buffer, contentType: string): Promise<void>;
}

export type IngestResult = {
  /** Mailboxes the message was stored in (a retry stores nothing again). */
  stored: Array<{ tenantId: string; mailboxId: string; created: boolean }>;
  /** Recipients no mailbox answers to. The raw mail stays in S3. */
  unrouted: string[];
};

const safeName = (name: string) => name.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 100);

/**
 * Stores one received mail: finds the mailbox of every recipient, then for each writes the
 * attachments, the message and the thread. Safe to run again for the same mail (SES message ID).
 */
export async function ingest(
  receipt: SesReceipt,
  deps: { store: MailStore; storage: RawMailStorage; index?: SearchIndexWriter | undefined },
): Promise<IngestResult> {
  const { store, storage, index } = deps;

  const routes = new Map<string, { tenantId: string; mailboxId: string }>();
  const unrouted: string[] = [];
  for (const recipient of receipt.recipients) {
    const route = await store.resolveAddress(addressLookupKeys(recipient));
    if (route) routes.set(`${route.tenantId}/${route.mailboxId}`, route);
    else unrouted.push(recipient);
  }
  if (routes.size === 0) return { stored: [], unrouted };

  const mail = await parseMime(
    await storage.getRaw(receipt.bucket, receipt.objectKey),
    receipt.messageId,
  );
  const receivedAt = new Date(receipt.timestamp).toISOString();

  const stored: IngestResult['stored'] = [];
  for (const { tenantId, mailboxId } of routes.values()) {
    const attachments = await saveAttachments(
      storage,
      `attachments/${tenantId}/${mailboxId}/${receipt.messageId}`,
      mail,
    );
    const message: Message = {
      tenantId,
      mailboxId,
      messageKey: receipt.messageId,
      rfcMessageId: mail.messageId,
      threadId: mail.threadId,
      folder: isJunk(receipt) ? 'junk' : 'inbox',
      receivedAt,
      subject: mail.subject,
      from: mail.from,
      to: mail.to,
      cc: mail.cc,
      snippet: mail.snippet,
      read: false,
      starred: false,
      labels: [],
      attachments,
      rawKey: receipt.objectKey,
      verdicts: {
        spf: receipt.spf,
        dkim: receipt.dkim,
        dmarc: receipt.dmarc,
        spam: receipt.spam,
        virus: receipt.virus,
      },
    };
    const created = await store.putMessage(message);
    if (created) await store.touchThread(message);
    // Also on a retry: the index file is keyed by the message, so writing it again is harmless,
    // and it covers a first attempt that stored the message but failed before indexing it.
    await index?.add(
      toSearchDoc({ tenantId, mailboxId, messageKey: receipt.messageId, receivedAt, mail }),
    );
    stored.push({ tenantId, mailboxId, created });
  }
  return { stored, unrouted };
}

async function saveAttachments(
  storage: RawMailStorage,
  prefix: string,
  mail: ParsedMail,
): Promise<AttachmentRef[]> {
  const refs: AttachmentRef[] = [];
  for (const [index, attachment] of mail.attachments.entries()) {
    const key = `${prefix}/${index}-${safeName(attachment.filename)}`;
    await storage.putAttachment(key, attachment.content, attachment.contentType);
    refs.push({
      key,
      filename: attachment.filename,
      contentType: attachment.contentType,
      size: attachment.size,
    });
  }
  return refs;
}
