import { parseMime } from '@repo/mail-core';
import { MemoryMailStore } from '@repo/mail-store';
import type { SearchDoc } from '@repo/search';
import { describe, expect, it } from 'vitest';
import { AllRecipientsSuppressedError, sendMail, type RawSender } from './send';

const draft = {
  from: { name: 'Team', address: 'team@mail.example.com' },
  to: [{ address: 'Alice@Example.org' }, { address: 'bob@example.org' }],
  bcc: [{ address: 'carol@example.org' }],
  subject: '見積のご連絡',
  text: 'お世話になっております。',
};

function setup() {
  const sent: Array<{ raw: Buffer; destination: string[] }> = [];
  const stored = new Map<string, Buffer>();
  const sender: RawSender = {
    sendRaw: async (raw, destination) => {
      sent.push({ raw, destination });
      return 'ses-out-1';
    },
  };
  const storage = { putSent: async (key: string, raw: Buffer) => void stored.set(key, raw) };
  return { store: new MemoryMailStore(), sender, storage, sent, stored };
}

describe('sendMail', () => {
  it('sends, keeps the raw mail, and records it in Sent as sending', async () => {
    const { store, sender, storage, sent, stored } = setup();
    const result = await sendMail(
      { tenantId: 't', mailboxId: 'm', draft },
      { store, sender, storage },
    );

    expect(sent[0]?.destination).toEqual([
      'alice@example.org',
      'bob@example.org',
      'carol@example.org',
    ]);
    const parsed = await parseMime(sent[0]!.raw, 'x');
    expect(parsed.subject).toBe('見積のご連絡');
    expect(parsed.messageId).toBe(result.rfcMessageId);
    expect(parsed.messageId).toMatch(/@mail\.example\.com>$/);
    // The Bcc recipient is in the SES destination only, never in the headers.
    expect(sent[0]!.raw.toString()).not.toContain('carol@example.org');
    expect(stored.has(`sent/t/m/${result.messageKey}`)).toBe(true);

    const [message] = (await store.listMessages('m', 'sent')).items;
    expect(message).toMatchObject({ deliveryStatus: 'sending', read: true, folder: 'sent' });
    expect(await store.findSent('ses-out-1')).toMatchObject({ messageKey: result.messageKey });
  });

  it('threads a reply with the mail it answers', async () => {
    const { store, sender, storage } = setup();
    const first = await sendMail(
      { tenantId: 't', mailboxId: 'm', draft },
      { store, sender, storage },
    );
    const reply = await sendMail(
      {
        tenantId: 't',
        mailboxId: 'm',
        draft: { ...draft, inReplyTo: first.rfcMessageId, references: [] },
      },
      { store, sender, storage },
    );
    expect(reply.threadId).toBe(first.threadId);
  });

  it('leaves suppressed recipients out, and refuses when none are left', async () => {
    const { store, sender, storage, sent } = setup();
    await store.putSuppression({
      tenantId: 't',
      address: 'bob@example.org',
      reason: 'bounce',
      at: 'x',
    });
    const result = await sendMail(
      { tenantId: 't', mailboxId: 'm', draft },
      { store, sender, storage },
    );
    expect(result.skipped).toEqual(['bob@example.org']);
    expect(sent[0]?.destination).not.toContain('bob@example.org');

    for (const address of ['alice@example.org', 'carol@example.org']) {
      await store.putSuppression({ tenantId: 't', address, reason: 'complaint', at: 'x' });
    }
    await expect(
      sendMail({ tenantId: 't', mailboxId: 'm', draft }, { store, sender, storage }),
    ).rejects.toBeInstanceOf(AllRecipientsSuppressedError);
  });

  it("does not use another tenant's suppression list", async () => {
    const { store, sender, storage } = setup();
    await store.putSuppression({
      tenantId: 'other',
      address: 'bob@example.org',
      reason: 'bounce',
      at: 'x',
    });
    const result = await sendMail(
      { tenantId: 't', mailboxId: 'm', draft },
      { store, sender, storage },
    );
    expect(result.skipped).toEqual([]);
  });

  it('marks the message failed when SES refuses it', async () => {
    const { store, storage } = setup();
    const sender: RawSender = {
      sendRaw: async () => {
        throw new Error('MessageRejected');
      },
    };
    await expect(
      sendMail({ tenantId: 't', mailboxId: 'm', draft }, { store, sender, storage }),
    ).rejects.toThrow('MessageRejected');
    expect((await store.listMessages('m', 'sent')).items[0]?.deliveryStatus).toBe('failed');
  });
});

describe('search index', () => {
  it('adds the sent mail to the index', async () => {
    const { store, sender, storage } = setup();
    const docs: SearchDoc[] = [];
    await sendMail(
      { tenantId: 't', mailboxId: 'm', draft },
      { store, sender, storage, index: { add: async (doc) => void docs.push(doc) } },
    );
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({
      tenantId: 't',
      mailboxId: 'm',
      subject: '見積のご連絡',
      fromAddress: 'team@mail.example.com',
    });
    expect(docs[0]?.to.toLowerCase()).toContain('alice@example.org');
  });
});
