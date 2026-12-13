import type { ParsedMail } from '@repo/mail-core';
import type { SearchDoc } from './types';

const MAX_BODY = 200_000;

export function toSearchDoc(input: {
  tenantId: string;
  mailboxId: string;
  messageKey: string;
  receivedAt: string;
  mail: Pick<ParsedMail, 'from' | 'to' | 'cc' | 'subject' | 'text' | 'attachments'>;
}): SearchDoc {
  const { mail } = input;
  return {
    tenantId: input.tenantId,
    mailboxId: input.mailboxId,
    messageKey: input.messageKey,
    receivedAt: input.receivedAt,
    fromAddress: mail.from?.address ?? '',
    fromName: mail.from?.name ?? '',
    to: [...mail.to, ...mail.cc]
      .map((person) => (person.name ? `${person.name} <${person.address}>` : person.address))
      .join(', '),
    subject: mail.subject,
    body: mail.text.slice(0, MAX_BODY),
    attachmentNames: mail.attachments.map((attachment) => attachment.filename).join('\n'),
    hasAttachment: mail.attachments.length > 0,
  };
}
