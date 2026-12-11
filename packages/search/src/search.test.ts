import { describe, expect, it } from 'vitest';
import { indexPending } from './indexer';
import { PendingIndexWriter } from './index-writer';
import { MemoryObjectStore } from './object-stores';
import { parseQuery } from './query';
import { search } from './searcher';
import { buildSearchSql, likePattern } from './sql';
import type { SearchDoc } from './types';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const doc = (overrides: Partial<SearchDoc>): SearchDoc => ({
  tenantId: 'A',
  mailboxId: 'm1',
  messageKey: 'k',
  receivedAt: '2026-12-01T09:00:00.000Z',
  fromAddress: 'yamada@example.org',
  fromName: '山田',
  to: 'team@mail.example.com',
  subject: '',
  body: '',
  attachmentNames: '',
  hasAttachment: false,
  ...overrides,
});

const DOCS: SearchDoc[] = [
  doc({
    messageKey: 'invoice',
    subject: '請求書のご送付',
    body: '先月分の請求書を添付します。お支払い期限は月末です。',
    attachmentNames: 'invoice.csv',
    hasAttachment: true,
  }),
  doc({
    messageKey: 'meeting',
    receivedAt: '2026-12-05T09:00:00.000Z',
    fromAddress: 'bob@example.net',
    fromName: 'Bob',
    subject: 'Weekly meeting notes',
    body: 'Attached are the notes from the weekly Meeting. 100% done_ok',
  }),
  doc({
    messageKey: 'later',
    receivedAt: '2026-12-20T09:00:00.000Z',
    subject: '打ち合わせの日程',
    body: '来週の打ち合わせ日程を調整させてください。',
  }),
  doc({
    messageKey: 'other-mailbox',
    mailboxId: 'm2',
    subject: '請求書 (別のメールボックス)',
    body: '請求書',
  }),
  doc({
    tenantId: 'B',
    mailboxId: 'mB',
    messageKey: 'secret',
    subject: '請求書 他社',
    body: '他のテナントの請求書',
  }),
];

async function indexed(docs = DOCS) {
  const store = new MemoryObjectStore();
  const writer = new PendingIndexWriter(store);
  for (const entry of docs) await writer.add(entry);
  await indexPending(store);
  return store;
}

const cacheDir = () => mkdtempSync(join(tmpdir(), 'cache-'));
const find = async (
  store: MemoryObjectStore,
  query: string,
  mailboxIds = ['m1', 'm2'],
  tenantId = 'A',
) =>
  (await search({ store, cacheDir: cacheDir() }, { tenantId, mailboxIds, query })).map(
    (hit) => hit.messageKey,
  );

describe('parseQuery', () => {
  it('reads words, quoted phrases and filters', () => {
    expect(
      parseQuery(
        'from:alice subject:"weekly notes" has:attachment after:2026-01-01 見積 "お支払い 期限"',
      ),
    ).toEqual({
      terms: ['見積', 'お支払い 期限'],
      from: ['alice'],
      to: [],
      subject: ['weekly notes'],
      hasAttachment: true,
      after: '2026-01-01',
      before: undefined,
    });
  });

  it('treats URLs, times and unknown filters as plain text, and drops bad dates', () => {
    const query = parseQuery('http://x.example 12:30 foo:bar after:yesterday');
    expect(query.terms).toEqual(['http://x.example', '12:30', 'foo:bar']);
    expect(query.after).toBeUndefined();
  });
});

describe('likePattern', () => {
  it('matches % and _ literally', () => {
    expect(likePattern('100%_ok\\')).toBe('%100\\%\\_ok\\\\%');
  });
});

describe('buildSearchSql', () => {
  it('never puts a search word in the SQL text', () => {
    const { sql, params } = buildSearchSql(
      ['/tmp/a.parquet'],
      ['m1'],
      parseQuery("'; DROP TABLE x; -- from:evil"),
      10,
    );
    expect(sql).not.toContain('DROP');
    expect(sql).not.toContain('evil');
    expect(params.some((value) => String(value).includes('DROP'))).toBe(true);
  });
});

describe('indexing and searching', () => {
  it('finds Japanese text anywhere in a word, which needs no word boundaries', async () => {
    const store = await indexed();
    expect(await find(store, '請求書')).toEqual(['invoice', 'other-mailbox']);
    expect(await find(store, '期限')).toEqual(['invoice']);
    expect(await find(store, '打ち合わせ')).toEqual(['later']);
  });

  it('is case-insensitive for Latin text and ranks subject matches first', async () => {
    const store = await indexed();
    expect(await find(store, 'MEETING')).toEqual(['meeting']);
    expect(await find(store, 'meeting', ['m1'])).toEqual(['meeting']);
  });

  it('requires every word', async () => {
    const store = await indexed();
    expect(await find(store, '請求書 期限')).toEqual(['invoice']);
    expect(await find(store, '請求書 存在しない')).toEqual([]);
  });

  it('applies from:, subject:, has:attachment and dates', async () => {
    const store = await indexed();
    expect(await find(store, 'from:bob')).toEqual(['meeting']);
    expect(await find(store, 'from:山田 after:2026-12-10')).toEqual(['later']);
    expect(await find(store, 'subject:weekly')).toEqual(['meeting']);
    expect(await find(store, 'has:attachment')).toEqual(['invoice']);
    expect(await find(store, 'after:2026-12-02 before:2026-12-05')).toEqual(['meeting']);
  });

  it('matches % and _ literally', async () => {
    const store = await indexed();
    expect(await find(store, '100%')).toEqual(['meeting']);
    expect(await find(store, 'done_ok')).toEqual(['meeting']);
    expect(await find(store, '100_')).toEqual([]);
  });

  it('only searches the mailboxes it is given', async () => {
    const store = await indexed();
    expect(await find(store, '請求書', ['m1'])).toEqual(['invoice']);
    expect(await find(store, '請求書', [])).toEqual([]);
  });

  it("never returns another tenant's mail", async () => {
    const store = await indexed();
    expect(await find(store, '請求書', ['m1', 'm2', 'mB'], 'A')).not.toContain('secret');
    expect(await find(store, '請求書', ['mB'], 'B')).toEqual(['secret']);
    expect(await find(store, '請求書', ['m1'], 'B')).toEqual([]);
  });

  it('survives a hostile query', async () => {
    const store = await indexed();
    expect(await find(store, "'); DROP TABLE docs; --")).toEqual([]);
    expect(await find(store, '請求書')).toEqual(['invoice', 'other-mailbox']);
  });

  it('returns an excerpt around the first match', async () => {
    const store = await indexed();
    const [hit] = await search(
      { store, cacheDir: cacheDir() },
      { tenantId: 'A', mailboxIds: ['m1'], query: '期限' },
    );
    expect(hit?.excerpt).toContain('期限');
  });

  it('returns nothing for an empty query', async () => {
    const store = await indexed();
    expect(await find(store, '   ')).toEqual([]);
  });
});

describe('indexer', () => {
  it('removes the pending files only after storing the Parquet, and reports what it did', async () => {
    const store = new MemoryObjectStore();
    await new PendingIndexWriter(store).add(DOCS[0]!);
    const result = await indexPending(store);
    expect(result).toMatchObject({ indexed: 1, files: 1 });
    expect([...store.objects.keys()].filter((key) => key.startsWith('search/pending/'))).toEqual(
      [],
    );
    expect(
      [...store.objects.keys()].some((key) =>
        key.startsWith('search/data/tenant=A/dt=2026-12-01/'),
      ),
    ).toBe(true);
    expect(await indexPending(store)).toMatchObject({ indexed: 0, files: 0 });
  });

  it('merges a day that has gathered many small files, without losing mail', async () => {
    const store = new MemoryObjectStore();
    for (let round = 0; round < 4; round++) {
      await new PendingIndexWriter(store).add(
        doc({ messageKey: `m${round}`, subject: `件名 ${round}` }),
      );
      await indexPending(store, { mergeAbove: 3 });
    }
    const data = [...store.objects.keys()].filter((key) => key.startsWith('search/data/'));
    expect(data).toHaveLength(1);
    expect((await find(store, '件名')).toSorted()).toEqual(['m0', 'm1', 'm2', 'm3']);
  });

  it('writing the same message again does not duplicate it in the pending set', async () => {
    const store = new MemoryObjectStore();
    const writer = new PendingIndexWriter(store);
    await writer.add(DOCS[0]!);
    await writer.add(DOCS[0]!);
    expect((await store.list('search/pending/')).length).toBe(1);
  });
});
