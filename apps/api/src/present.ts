import { messageId, type MessageDetail, type MessageSummary } from '@repo/api-contract';
import type { ParsedMail } from '@repo/mail-core';
import type { Message } from '@repo/mail-store';

export const summaryOf = (message: Message): MessageSummary => ({
  id: messageId(message.receivedAt, message.messageKey),
  threadId: message.threadId,
  folder: message.folder,
  receivedAt: message.receivedAt,
  subject: message.subject,
  ...(message.from ? { from: message.from } : {}),
  to: message.to,
  snippet: message.snippet,
  read: message.read,
  starred: message.starred,
  labels: message.labels,
  hasAttachments: message.attachments.length > 0,
  ...(message.deliveryStatus ? { deliveryStatus: message.deliveryStatus } : {}),
});

export const detailOf = (message: Message, parsed: ParsedMail): MessageDetail => ({
  ...summaryOf(message),
  cc: message.cc,
  text: parsed.text,
  ...(parsed.html ? { html: parsed.html } : {}),
  attachments: message.attachments.map((attachment, index) => ({
    index,
    filename: attachment.filename,
    contentType: attachment.contentType,
    size: attachment.size,
  })),
  rfcMessageId: message.rfcMessageId,
  ...(message.verdicts ? { verdicts: message.verdicts } : {}),
});
