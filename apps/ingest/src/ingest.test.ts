import { readFileSync } from 'node:fs';
import type { SesReceipt } from '@repo/mail-core';
import { MemoryMailStore } from '@repo/mail-store';
import type { SearchDoc } from '@repo/search';
import { describe, expect, it } from 'vitest';
import { createHandler } from './handler';
import { ingest, type RawMailStorage } from './ingest';

const fixture = (name: string) =>
  readFileSync(new URL(`../../../packages/mail-core/fixtures/${name}`, import.meta.url));

function fakeStorage(raw: Buffer) {
  const attachments = new Map<string, Buffer>();
  const storage: RawMailStorage = {
    getRaw: async () => raw,
    putAttachment: async (key, content) => void attachments.set(key, content),
  };
  return { storage, attachments };
}

const receipt = (overrides: Partial<SesReceipt> = {}): SesReceipt => ({
  recipients: ['team+x@mail.example.com'],
  messageId: 'ses-1',
  timestamp: '2026-12-01T00:00:00.000Z',
  source: 'yamada@example.org',
  spf: 'PASS',
  dkim: 'PASS',
  dmarc: 'PASS',
  spam: 'PASS',
  virus: 'PASS',
  bucket: 'bucket',
  objectKey: 'raw/ses-1',
  ...overrides,
});

async function setup() {
  const store = new MemoryMailStore();
  await store.putMailbox({
    tenantId: 't1',
    mailboxId: 'm1',
    address: 'team@mail.example.com',
    name: 'Team',
    aliases: [],
  });
  await store.putMailbox({
    tenantId: 't2',
    mailboxId: 'm2',
    address: 'ops@mail.example.com',
    name: 'Ops',
    aliases: ['*@other.example.com'],
  });
  return store;
}

describe('ingest', () => {
  it('stores the message, its attachments and the thread', async () => {
    const store = await setup();
    const { storage, attachments } = fakeStorage(fixture('japanese-attachment.eml'));

    const result = await ingest(receipt(), { store, storage });

    expect(result.stored).toEqual([{ tenantId: 't1', mailboxId: 'm1', created: true }]);
    const [message] = (await store.listMessages('m1', 'inbox')).items;
    expect(message).toMatchObject({
      subject: '請求書のご送付',
      folder: 'inbox',
      read: false,
      verdicts: { dmarc: 'PASS' },
    });
    expect(message?.attachments[0]?.key).toBe('attachments/t1/m1/ses-1/0-invoice.csv');
    expect(attachments.get('attachments/t1/m1/ses-1/0-invoice.csv')?.toString()).toContain(
      '1,1000',
    );
    expect(await store.getThread('m1', message!.threadId)).toMatchObject({ count: 1, unread: 1 });
  });

  it('stores nothing twice when SQS delivers the same mail again', async () => {
    const store = await setup();
    const { storage } = fakeStorage(fixture('japanese-attachment.eml'));
    await ingest(receipt(), { store, storage });
    const again = await ingest(receipt(), { store, storage });

    expect(again.stored[0]?.created).toBe(false);
    expect((await store.listMessages('m1', 'inbox')).items).toHaveLength(1);
    expect(
      await store.getThread('m1', (await store.listMessages('m1', 'inbox')).items[0]!.threadId),
    ).toMatchObject({ count: 1 });
  });

  it("keeps each tenant's copy apart when a mail has recipients in two tenants", async () => {
    const store = await setup();
    const { storage } = fakeStorage(fixture('reply.eml'));
    await ingest(receipt({ recipients: ['team@mail.example.com', 'anyone@other.example.com'] }), {
      store,
      storage,
    });
    expect((await store.listMessages('m1', 'inbox')).items).toHaveLength(1);
    expect((await store.listMessages('m2', 'inbox')).items).toHaveLength(1);
  });

  it('files a spam-flagged mail under junk', async () => {
    const store = await setup();
    const { storage } = fakeStorage(fixture('reply.eml'));
    await ingest(receipt({ spam: 'FAIL' }), { store, storage });
    expect((await store.listMessages('m1', 'junk')).items).toHaveLength(1);
    expect((await store.listMessages('m1', 'inbox')).items).toHaveLength(0);
  });

  it('reports recipients nobody answers to, and does not read the mail', async () => {
    const store = await setup();
    let read = false;
    const storage: RawMailStorage = {
      getRaw: async () => ((read = true), Buffer.alloc(0)),
      putAttachment: async () => {},
    };
    const result = await ingest(receipt({ recipients: ['nobody@elsewhere.org'] }), {
      store,
      storage,
    });
    expect(result).toEqual({ stored: [], unrouted: ['nobody@elsewhere.org'] });
    expect(read).toBe(false);
  });
});

describe('handler', () => {
  const sesBody = JSON.stringify({
    mail: { messageId: 'ses-1', timestamp: '2026-12-01T00:00:00.000Z', source: 'a@b.c' },
    receipt: {
      recipients: ['team@mail.example.com'],
      action: { type: 'S3', bucketName: 'bucket', objectKey: 'raw/ses-1' },
    },
  });

  it('reads the SNS envelope and reports only the failed records', async () => {
    const store = await setup();
    const { storage } = fakeStorage(fixture('reply.eml'));
    const handler = createHandler({ store, storage });

    const response = await handler({
      Records: [
        { messageId: 'ok', body: JSON.stringify({ Message: sesBody }) },
        { messageId: 'bad', body: 'not json' },
      ],
    } as never);

    expect(response.batchItemFailures).toEqual([{ itemIdentifier: 'bad' }]);
    expect((await store.listMessages('m1', 'inbox')).items).toHaveLength(1);
  });
});

describe('search index', () => {
  it("adds one document per mailbox, again on a retry, with the mail's text", async () => {
    const store = await setup();
    const { storage } = fakeStorage(fixture('japanese-attachment.eml'));
    const docs: SearchDoc[] = [];
    const index = { add: async (doc: SearchDoc) => void docs.push(doc) };

    await ingest(receipt(), { store, storage, index });
    await ingest(receipt(), { store, storage, index });

    expect(docs).toHaveLength(2);
    expect(docs[0]).toMatchObject({
      tenantId: 't1',
      mailboxId: 'm1',
      messageKey: 'ses-1',
      subject: '請求書のご送付',
      fromAddress: 'yamada@example.org',
      attachmentNames: 'invoice.csv',
      hasAttachment: true,
    });
    expect(docs[0]?.body).toContain('先月分の請求書');
  });
});
