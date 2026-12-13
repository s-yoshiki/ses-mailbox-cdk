import { MemoryMailStore } from '@repo/mail-store';
import { describe, expect, it } from 'vitest';
import { applyEvent, type SesEvent } from './events';
import { createHandler } from './handler';

async function setup() {
  const store = new MemoryMailStore();
  const ref = {
    tenantId: 't',
    mailboxId: 'm',
    receivedAt: '2026-12-01T00:00:00.000Z',
    messageKey: 'k',
  };
  await store.putMessage({
    ...ref,
    rfcMessageId: '<k@x>',
    threadId: 'th',
    folder: 'sent',
    subject: 's',
    to: [],
    cc: [],
    snippet: '',
    read: true,
    starred: false,
    labels: [],
    attachments: [],
    rawKey: 'sent/k',
    deliveryStatus: 'sending',
  });
  await store.linkSent('ses-1', ref);
  return { store, ref };
}

const status = async (
  store: MemoryMailStore,
  ref: { mailboxId: string; receivedAt: string; messageKey: string },
) => (await store.getMessage(ref.mailboxId, ref.receivedAt, ref.messageKey))?.deliveryStatus;

describe('applyEvent', () => {
  it('marks a delivery', async () => {
    const { store, ref } = await setup();
    await applyEvent({ eventType: 'Delivery', mail: { messageId: 'ses-1' } }, { store });
    expect(await status(store, ref)).toBe('delivered');
  });

  it('suppresses the recipients of a permanent bounce, for that tenant only', async () => {
    const { store, ref } = await setup();
    const bounce: SesEvent = {
      eventType: 'Bounce',
      mail: { messageId: 'ses-1' },
      bounce: {
        bounceType: 'Permanent',
        bouncedRecipients: [{ emailAddress: 'Gone@Example.org' }],
      },
    };
    await applyEvent(bounce, { store, now: () => new Date('2026-12-02T00:00:00Z') });
    expect(await status(store, ref)).toBe('bounced');
    expect(await store.findSuppressed('t', ['gone@example.org'])).toEqual(['gone@example.org']);
    expect(await store.findSuppressed('other', ['gone@example.org'])).toEqual([]);
  });

  it('does not suppress a transient bounce or change the status', async () => {
    const { store, ref } = await setup();
    await applyEvent(
      {
        eventType: 'Bounce',
        mail: { messageId: 'ses-1' },
        bounce: {
          bounceType: 'Transient',
          bouncedRecipients: [{ emailAddress: 'full@example.org' }],
        },
      },
      { store },
    );
    expect(await store.findSuppressed('t', ['full@example.org'])).toEqual([]);
    expect(await status(store, ref)).toBe('sending');
  });

  it('keeps the worst outcome when events arrive out of order', async () => {
    const { store, ref } = await setup();
    await applyEvent(
      {
        eventType: 'Complaint',
        mail: { messageId: 'ses-1' },
        complaint: { complainedRecipients: [{ emailAddress: 'a@example.org' }] },
      },
      { store },
    );
    await applyEvent({ eventType: 'Delivery', mail: { messageId: 'ses-1' } }, { store });
    expect(await status(store, ref)).toBe('complained');
  });

  it('ignores events that are not outcomes, and messages it did not send', async () => {
    const { store } = await setup();
    expect(await applyEvent({ eventType: 'Send', mail: { messageId: 'ses-1' } }, { store })).toBe(
      'ignored',
    );
    expect(
      await applyEvent({ eventType: 'Delivery', mail: { messageId: 'nope' } }, { store }),
    ).toBe('unknown-message');
  });
});

describe('handler', () => {
  it('reports the records that fail', async () => {
    const { store } = await setup();
    const response = await createHandler({ store })({
      Records: [
        {
          messageId: 'a',
          body: JSON.stringify({ eventType: 'Delivery', mail: { messageId: 'ses-1' } }),
        },
        { messageId: 'b', body: '{' },
      ],
    } as never);
    expect(response.batchItemFailures).toEqual([{ itemIdentifier: 'b' }]);
  });
});
