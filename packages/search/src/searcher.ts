import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { openDuckDb, type DuckDb } from './duckdb';
import { DATA_PREFIX, partitionOf } from './indexer';
import { isEmptyQuery, parseQuery } from './query';
import { buildSearchSql } from './sql';
import type { ObjectStore, SearchHit, SearchRequest } from './types';

export type SearchDeps = {
  store: ObjectStore;
  /** Where downloaded Parquet files are kept between calls (a warm Lambda reuses them). */
  cacheDir?: string;
};

const MAX_LIMIT = 200;
let shared: { scratch: string; db: DuckDb } | undefined;

/**
 * Searches one tenant's mail. Only that tenant's files are read, only the days the query allows,
 * and only the mailboxes the caller named: the tenant and mailboxes never come from the query text.
 */
export async function search(deps: SearchDeps, request: SearchRequest): Promise<SearchHit[]> {
  const query = parseQuery(request.query);
  if (isEmptyQuery(query) || request.mailboxIds.length === 0) return [];

  const prefix = `${DATA_PREFIX}tenant=${request.tenantId}/`;
  const objects = (await deps.store.list(prefix)).filter((object) => {
    const day = partitionOf(object.key)?.day;
    return (
      day !== undefined &&
      (!query.after || day >= query.after) &&
      (!query.before || day <= query.before)
    );
  });
  if (objects.length === 0) return [];

  const cache = deps.cacheDir ?? join(tmpdir(), 'search-cache');
  mkdirSync(cache, { recursive: true });
  const files: string[] = [];
  for (const object of objects) {
    // The ETag is part of the name, so a rewritten file is never read from a stale copy.
    const local = join(
      cache,
      `${createHash('sha1')
        .update(object.key + object.etag)
        .digest('hex')}.parquet`,
    );
    if (!existsSync(local)) writeFileSync(local, await deps.store.get(object.key));
    files.push(local);
  }

  shared ??= (() => {
    const scratch = mkdtempSync(join(tmpdir(), 'search-'));
    return { scratch, db: undefined as never };
  })();
  shared.db ??= await openDuckDb(shared.scratch);

  const limit = Math.min(Math.max(request.limit ?? 50, 1), MAX_LIMIT);
  const { sql, params } = buildSearchSql(files, request.mailboxIds, query, limit);
  const rows = await shared.db.rows<{
    mailbox_id: string;
    message_key: string;
    received_at: string;
    excerpt: string;
  }>(sql, params);
  return rows.map((row) => ({
    mailboxId: row.mailbox_id,
    messageKey: row.message_key,
    receivedAt: row.received_at,
    excerpt: row.excerpt.replace(/\s+/g, ' ').trim(),
  }));
}
