import { simpleParser, type AddressObject, type ParsedMail as Raw } from 'mailparser';
import { normalizeAddress } from './address';
import { snippetOf, tokenize } from './tokens';
import { threadIdOf } from './thread';

export type Person = { name: string; address: string };

export type ParsedAttachment = {
  filename: string;
  contentType: string;
  size: number;
  content: Buffer;
  /** Set for an inline image, referenced from the HTML by `cid:`. */
  contentId?: string | undefined;
};

export type ParsedMail = {
  /** The `Message-ID` header, or a synthetic one when it is missing. */
  messageId: string;
  inReplyTo?: string | undefined;
  references: string[];
  threadId: string;
  subject: string;
  from?: Person | undefined;
  to: Person[];
  cc: Person[];
  replyTo?: Person | undefined;
  date: string;
  text: string;
  html?: string | undefined;
  snippet: string;
  /** Bi-gram tokens of the subject and body, for the search index. */
  tokens: string;
  attachments: ParsedAttachment[];
};

const people = (field: AddressObject | AddressObject[] | undefined): Person[] =>
  [field ?? []]
    .flat()
    .flatMap((object) => object.value)
    .filter((entry) => entry.address)
    .map((entry) => ({ name: entry.name, address: normalizeAddress(entry.address!) }));

const idList = (value: string | string[] | undefined): string[] =>
  [value ?? []]
    .flat()
    .flatMap((entry) => entry.split(/\s+/))
    .filter(Boolean);

/** Parses a raw MIME message. `fallbackId` names a message that has no `Message-ID`. */
export async function parseMime(raw: Buffer, fallbackId: string): Promise<ParsedMail> {
  const mail: Raw = await simpleParser(raw);
  const messageId = mail.messageId ?? `<${fallbackId}@generated.invalid>`;
  const references = idList(mail.references);
  const inReplyTo = mail.inReplyTo;
  const text = mail.text ?? '';
  const subject = mail.subject ?? '';
  return {
    messageId,
    inReplyTo,
    references,
    threadId: threadIdOf({ messageId, inReplyTo, references }),
    subject,
    from: people(mail.from)[0],
    to: people(mail.to),
    cc: people(mail.cc),
    replyTo: people(mail.replyTo)[0],
    date: (mail.date ?? new Date()).toISOString(),
    text,
    html: mail.html || undefined,
    snippet: snippetOf(text),
    tokens: tokenize(`${subject} ${text}`),
    attachments: mail.attachments.map((attachment, index) => ({
      filename: attachment.filename ?? `attachment-${index + 1}`,
      contentType: attachment.contentType,
      size: attachment.size,
      content: attachment.content,
      contentId: attachment.cid,
    })),
  };
}
