// Phase 0 spike (docs/plan.md, section 4): can DuckDB write Parquet, search it with ILIKE and a
// full-text index over character bi-grams, and load `httpfs` without fetching it at run time?
// Run: `pnpm --filter @repo/duckdb-spike spike`. Set SPIKE_S3_URI=s3://bucket/prefix to also
// write to and read from S3 with the credentials in the environment.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DuckDBInstance } from '@duckdb/node-api';

const bigrams = (text: string): string => {
  const chars = [...text.replace(/\s+/g, '')];
  return chars
    .slice(0, -1)
    .map((_, i) => chars[i]! + chars[i + 1]!)
    .join(' ');
};

const time = async <T>(label: string, run: () => Promise<T>): Promise<T> => {
  const start = performance.now();
  const result = await run();
  console.log(`${label}: ${(performance.now() - start).toFixed(0)}ms`);
  return result;
};

const dir = mkdtempSync(join(tmpdir(), 'spike-'));
const instance = await DuckDBInstance.create(':memory:', { threads: '1' });
const db = await instance.connect();
const rows = async (sql: string) => (await db.runAndReadAll(sql)).getRowObjectsJson();

const mails = [
  ['m1', 'tenantA', '請求書のご送付', '先月分の請求書を添付します。ご確認ください。'],
  ['m2', 'tenantA', 'Meeting notes', 'Attached are the notes from the weekly meeting.'],
  ['m3', 'tenantB', '打ち合わせの日程', '来週の打ち合わせ日程を調整させてください。'],
] as const;
await db.run(
  `CREATE TABLE mails (id VARCHAR, tenant VARCHAR, subject VARCHAR, body VARCHAR, body_tokens VARCHAR)`,
);
for (const [id, tenant, subject, body] of mails) {
  await db.run(`INSERT INTO mails VALUES (?, ?, ?, ?, ?)`, [
    id,
    tenant,
    subject,
    body,
    bigrams(`${subject}${body}`),
  ] as never);
}

const out = join(dir, 'search');
await time('write parquet (partitioned by tenant)', () =>
  db.run(`COPY mails TO '${out}' (FORMAT parquet, COMPRESSION zstd, PARTITION_BY (tenant))`),
);
console.log(
  'ILIKE',
  await rows(
    `SELECT id FROM read_parquet('${out}/*/*.parquet', hive_partitioning = true) WHERE tenant = 'tenantA' AND body ILIKE '%請求書%'`,
  ),
);

// Full-text search over bi-grams: the stemmer is off, so tokens are matched as they are.
await db
  .run(`INSTALL fts`)
  .catch((error: unknown) => console.log('fts is not bundled:', String(error)));
try {
  await db.run(`LOAD fts`);
  await db.run(
    `PRAGMA create_fts_index('mails', 'id', 'body_tokens', stemmer = 'none', stopwords = 'none', lower = 0)`,
  );
  console.log(
    'FTS',
    await rows(
      `SELECT id, fts_main_mails.match_bm25(id, '${bigrams('打ち合わせ')}') AS score FROM mails WHERE score IS NOT NULL ORDER BY score DESC`,
    ),
  );
} catch (error) {
  console.log('FTS unavailable here (no extension download in this network):', String(error));
}

// httpfs must be loadable without the network at run time (the Lambda cannot download it).
try {
  await db.run(`LOAD httpfs`);
  console.log('httpfs: loaded');
} catch (error) {
  console.log('httpfs: not loadable offline:', String(error));
}

const s3 = process.env.SPIKE_S3_URI;
if (s3) {
  await db.run(`CREATE SECRET (TYPE s3, PROVIDER credential_chain)`);
  await time('write parquet to S3', () =>
    db.run(`COPY mails TO '${s3}/spike.parquet' (FORMAT parquet)`),
  );
  await time('read parquet from S3', () =>
    rows(`SELECT count(*) FROM read_parquet('${s3}/spike.parquet')`),
  );
}
