import type { ObjectStore, SearchDoc, SearchIndexWriter } from './types';

export const PENDING_PREFIX = 'search/pending/';

/**
 * Leaves one small JSON file per message. The indexer turns them into Parquet in batches, so a
 * message never waits on a Parquet write and the writer needs no DuckDB. The key is the message's
 * own, so writing the same message again (a retried delivery) replaces the file.
 */
export class PendingIndexWriter implements SearchIndexWriter {
  constructor(private readonly store: ObjectStore) {}

  async add(doc: SearchDoc): Promise<void> {
    const key = `${PENDING_PREFIX}${doc.tenantId}/${doc.mailboxId}/${doc.messageKey}.json`;
    await this.store.put(key, Buffer.from(JSON.stringify(doc)), 'application/json');
  }
}
