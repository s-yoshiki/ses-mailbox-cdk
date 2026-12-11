import { createHash } from 'node:crypto';

/**
 * A thread is named after the first message it knows of: the oldest entry of `References`, else the
 * message replied to, else the message itself. Replies therefore land in the thread of the mail
 * they answer, without a lookup.
 */
export function threadIdOf(mail: {
  messageId: string;
  inReplyTo?: string | undefined;
  references: string[];
}): string {
  const root = mail.references[0] ?? mail.inReplyTo ?? mail.messageId;
  return createHash('sha256').update(root.trim().toLowerCase()).digest('hex').slice(0, 24);
}
