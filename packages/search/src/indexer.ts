import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDuckDb } from './duckdb';
import { PENDING_PREFIX } from './index-writer';
import type { ObjectStore } from './types';

export const DATA_PREFIX = 'search/data/';

export type IndexerResult = { indexed: number; files: number; merged: number };

/** The tenant and day a data file belongs to, from its key. */
export const partitionOf = (key: string) => {
  const match = /^search\/data\/tenant=([^/]+)\/dt=(\d{4}-\d{2}-\d{2})\//.exec(key);
  return match ? { tenantId: match[1]!, day: match[2]! } : undefined;
};

const COLUMNS = `{
  tenantId: 'VARCHAR', mailboxId: 'VARCHAR', messageKey: 'VARCHAR', receivedAt: 'VARCHAR',
  fromAddress: 'VARCHAR', fromName: 'VARCHAR', "to": 'VARCHAR', subject: 'VARCHAR', body: 'VARCHAR',
  attachmentNames: 'VARCHAR', hasAttachment: 'BOOLEAN'
}`;

/**
 * Turns the pending per-message JSON files into Parquet, partitioned by tenant and day
 * (`search/data/tenant=<t>/dt=<day>/`), then removes them. A day that has collected more than
 * `mergeAbove` small files is rewritten as one. Run it on a schedule; it is safe to run twice.
 */
export async function indexPending(
  store: ObjectStore,
  options: { mergeAbove?: number; maxPending?: number } = {},
): Promise<IndexerResult> {
  const { mergeAbove = 20, maxPending = 5000 } = options;
  const work = mkdtempSync(join(tmpdir(), 'indexer-'));
  try {
    const db = await openDuckDb(work);
    const pending = (await store.list(PENDING_PREFIX)).slice(0, maxPending);
    let indexed = 0;
    let files = 0;

    if (pending.length > 0) {
      const input = join(work, 'in');
      mkdirSync(input);
      for (const [index, object] of pending.entries()) {
        writeFileSync(join(input, `${index}.json`), await store.get(object.key));
      }
      await db.run(
        `CREATE TABLE docs AS SELECT *, substr(receivedAt, 1, 10) AS dt
         FROM read_json('${input}/*.json', format = 'auto', columns = ${COLUMNS})`,
      );
      const out = join(work, 'out');
      await db.run(
        `COPY (SELECT tenantId AS tenant, dt, mailboxId AS mailbox_id, messageKey AS message_key,
                      receivedAt AS received_at, fromAddress AS from_address, fromName AS from_name,
                      "to" AS to_text, subject, body, attachmentNames AS attachment_names,
                      hasAttachment AS has_attachment FROM docs)
         TO '${out}' (FORMAT parquet, COMPRESSION zstd, PARTITION_BY (tenant, dt),
                      FILENAME_PATTERN 'part-{uuid}')`,
      );
      for (const file of walk(out)) {
        const relative = file
          .slice(out.length + 1)
          .split('\\')
          .join('/');
        const part = /^tenant=(.+)\/dt=(.+)\/(.+)$/.exec(relative);
        if (!part) continue;
        // Hive escapes odd characters in partition values; tenant IDs here are plain hex.
        await store.put(
          `${DATA_PREFIX}tenant=${part[1]}/dt=${part[2]}/${part[3]}`,
          readFileSync(file),
        );
        files += 1;
      }
      const count = await db.rows<{ n: string | number }>('SELECT count(*) AS n FROM docs');
      indexed = Number(count[0]?.n ?? 0);
      // Only after the Parquet is stored, so a failure leaves the pending files for the next run.
      await store.delete(pending.map((object) => object.key));
    }

    const merged = await mergeSmallFiles(store, db, work, mergeAbove);
    return { indexed, files, merged };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

async function mergeSmallFiles(
  store: ObjectStore,
  db: Awaited<ReturnType<typeof openDuckDb>>,
  work: string,
  mergeAbove: number,
): Promise<number> {
  const byPartition = new Map<string, string[]>();
  for (const object of await store.list(DATA_PREFIX)) {
    const partition = partitionOf(object.key);
    if (!partition) continue;
    const id = `${partition.tenantId}/${partition.day}`;
    byPartition.set(id, [...(byPartition.get(id) ?? []), object.key]);
  }
  let merged = 0;
  for (const [id, keys] of byPartition) {
    if (keys.length <= mergeAbove) continue;
    const local = join(work, `merge-${merged}`);
    mkdirSync(local);
    for (const [index, key] of keys.entries())
      writeFileSync(join(local, `${index}.parquet`), await store.get(key));
    const target = join(work, `merged-${merged}.parquet`);
    await db.run(
      `COPY (SELECT * FROM read_parquet('${local}/*.parquet', union_by_name = true) ORDER BY received_at)
       TO '${target}' (FORMAT parquet, COMPRESSION zstd)`,
    );
    const [tenantId, day] = id.split('/');
    const mergedKey = `${DATA_PREFIX}tenant=${tenantId}/dt=${day}/merged-${Date.now()}.parquet`;
    await store.put(mergedKey, readFileSync(target));
    await store.delete(keys);
    merged += 1;
  }
  return merged;
}
