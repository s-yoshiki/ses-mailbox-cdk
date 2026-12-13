/** What the search index keeps of a message. Immutable: a move or a flag change does not touch it. */
export type SearchDoc = {
  tenantId: string;
  mailboxId: string;
  messageKey: string;
  /** ISO timestamp; with `messageKey` it is the message's address in the table. */
  receivedAt: string;
  fromAddress: string;
  fromName: string;
  /** All recipients, `Name <address>` separated by commas. */
  to: string;
  subject: string;
  body: string;
  /** File names of the attachments, separated by newlines. */
  attachmentNames: string;
  hasAttachment: boolean;
};

export type SearchRequest = {
  tenantId: string;
  /** The mailboxes the caller may search. The caller (the API) has already checked access. */
  mailboxIds: string[];
  query: string;
  limit?: number | undefined;
};

export type SearchHit = {
  mailboxId: string;
  messageKey: string;
  receivedAt: string;
  /** A piece of the body around the first match. */
  excerpt: string;
};

/** Where index files live. S3 in production, memory in tests. */
export interface ObjectStore {
  list(prefix: string): Promise<Array<{ key: string; etag: string; size: number }>>;
  get(key: string): Promise<Buffer>;
  put(key: string, body: Buffer, contentType?: string): Promise<void>;
  delete(keys: string[]): Promise<void>;
}

/** Records a message in the index. Called by ingest and by sending. */
export interface SearchIndexWriter {
  add(doc: SearchDoc): Promise<void>;
}
