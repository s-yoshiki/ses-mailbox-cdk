import { randomUUID } from 'node:crypto';
import MailComposer from 'nodemailer/lib/mail-composer';

export type Address = { name?: string | undefined; address: string };

export type Draft = {
  from: Address;
  to: Address[];
  cc?: Address[] | undefined;
  bcc?: Address[] | undefined;
  subject: string;
  text: string;
  html?: string | undefined;
  /** The `Message-ID` of the mail this answers. */
  inReplyTo?: string | undefined;
  /** The `References` chain of the mail this answers, oldest first (without the mail itself). */
  references?: string[] | undefined;
  attachments?:
    | Array<{ filename: string; content: Buffer; contentType?: string | undefined }>
    | undefined;
};

/** A `Message-ID` in the sender's own domain, which receiving servers like better than a random host. */
export const newMessageId = (from: string): string =>
  `<${randomUUID()}@${from.slice(from.lastIndexOf('@') + 1)}>`;

/** Builds the raw MIME. Bcc recipients are left out of the headers (they are in the SES destination). */
export async function composeMime(draft: Draft, messageId: string): Promise<Buffer> {
  const references = draft.inReplyTo
    ? [...(draft.references ?? []), draft.inReplyTo]
    : draft.references;
  return new MailComposer({
    from: draft.from,
    to: draft.to,
    cc: draft.cc ?? [],
    subject: draft.subject,
    text: draft.text,
    html: draft.html,
    messageId,
    inReplyTo: draft.inReplyTo,
    references,
    attachments: draft.attachments,
  })
    .compile()
    .build();
}
