export type Verdict = 'PASS' | 'FAIL' | 'GRAY' | 'PROCESSING_FAILED' | 'DISABLED';

export type SesReceipt = {
  /** The envelope recipients that matched the rule. */
  recipients: string[];
  messageId: string;
  timestamp: string;
  source: string;
  spf: Verdict;
  dkim: Verdict;
  dmarc: Verdict;
  spam: Verdict;
  virus: Verdict;
  bucket: string;
  objectKey: string;
};

type Raw = {
  mail?: { messageId?: string; timestamp?: string; source?: string; destination?: string[] };
  receipt?: {
    recipients?: string[];
    spfVerdict?: { status?: Verdict };
    dkimVerdict?: { status?: Verdict };
    dmarcVerdict?: { status?: Verdict };
    spamVerdict?: { status?: Verdict };
    virusVerdict?: { status?: Verdict };
    action?: { type?: string; bucketName?: string; objectKey?: string };
  };
};

/**
 * Reads the notification SES publishes for the S3 action (the SNS message body). Throws when it
 * names no stored object, so a bad message goes to the dead-letter queue rather than being dropped.
 */
export function parseSesNotification(body: string): SesReceipt {
  const raw = JSON.parse(body) as Raw;
  const { mail, receipt } = raw;
  const action = receipt?.action;
  if (!mail?.messageId || action?.type !== 'S3' || !action.bucketName || !action.objectKey) {
    throw new Error('not an SES S3 receipt notification');
  }
  return {
    recipients: receipt?.recipients ?? mail.destination ?? [],
    messageId: mail.messageId,
    timestamp: mail.timestamp ?? new Date().toISOString(),
    source: mail.source ?? '',
    spf: receipt?.spfVerdict?.status ?? 'DISABLED',
    dkim: receipt?.dkimVerdict?.status ?? 'DISABLED',
    dmarc: receipt?.dmarcVerdict?.status ?? 'DISABLED',
    spam: receipt?.spamVerdict?.status ?? 'DISABLED',
    virus: receipt?.virusVerdict?.status ?? 'DISABLED',
    bucket: action.bucketName,
    objectKey: action.objectKey,
  };
}

/** A mail goes to the spam folder when SES flags it as spam or fails the sender checks that DMARC covers. */
export const isJunk = (receipt: Pick<SesReceipt, 'spam' | 'virus' | 'dmarc'>): boolean =>
  receipt.spam === 'FAIL' || receipt.virus === 'FAIL' || receipt.dmarc === 'FAIL';
