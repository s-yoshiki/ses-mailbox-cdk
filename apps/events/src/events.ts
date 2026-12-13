import { normalizeAddress } from '@repo/mail-core';
import type { DeliveryStatus, MailStore } from '@repo/mail-store';

type Recipient = { emailAddress: string };

/** The part of an SES event (configuration set event destination) this app reads. */
export type SesEvent = {
  eventType: 'Send' | 'Delivery' | 'Bounce' | 'Complaint' | 'Reject' | 'DeliveryDelay' | string;
  mail: { messageId: string };
  bounce?: {
    bounceType?: 'Permanent' | 'Transient' | 'Undetermined';
    bouncedRecipients?: Recipient[];
  };
  complaint?: { complainedRecipients?: Recipient[] };
};

/** The worst thing that happened to a message wins: one bounce among five deliveries shows as bounced. */
const RANK: Record<DeliveryStatus, number> = {
  failed: 0,
  sending: 1,
  delayed: 2,
  delivered: 3,
  rejected: 4,
  bounced: 5,
  complained: 6,
};

const STATUS: Record<string, DeliveryStatus | undefined> = {
  Delivery: 'delivered',
  DeliveryDelay: 'delayed',
  Reject: 'rejected',
  Bounce: 'bounced',
  Complaint: 'complained',
};

export type EventOutcome = 'unknown-message' | 'ignored' | 'updated';

/**
 * Applies a delivery event: the message's status, and the suppression list. A permanent bounce or a
 * complaint puts the recipient on the sender's tenant's list, so the tenant stops sending to it.
 */
export async function applyEvent(
  event: SesEvent,
  deps: { store: MailStore; now?: () => Date },
): Promise<EventOutcome> {
  const { store } = deps;
  const status = STATUS[event.eventType];
  if (!status) return 'ignored';

  const ref = await store.findSent(event.mail.messageId);
  if (!ref) return 'unknown-message';

  const at = (deps.now?.() ?? new Date()).toISOString();
  if (event.eventType === 'Bounce' && event.bounce?.bounceType === 'Permanent') {
    for (const { emailAddress } of event.bounce.bouncedRecipients ?? []) {
      await store.putSuppression({
        tenantId: ref.tenantId,
        address: normalizeAddress(emailAddress),
        reason: 'bounce',
        at,
      });
    }
  }
  if (event.eventType === 'Complaint') {
    for (const { emailAddress } of event.complaint?.complainedRecipients ?? []) {
      await store.putSuppression({
        tenantId: ref.tenantId,
        address: normalizeAddress(emailAddress),
        reason: 'complaint',
        at,
      });
    }
  }

  const message = await store.getMessage(ref.mailboxId, ref.receivedAt, ref.messageKey);
  const current = message?.deliveryStatus ?? 'sending';
  // A transient bounce is not a verdict; SES keeps retrying and reports the final result later.
  const isTransient = event.eventType === 'Bounce' && event.bounce?.bounceType !== 'Permanent';
  if (message && !isTransient && RANK[status] > RANK[current]) {
    await store.setDeliveryStatus(ref, status);
  }
  return 'updated';
}
