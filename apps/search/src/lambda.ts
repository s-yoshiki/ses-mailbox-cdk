import { S3Client } from '@aws-sdk/client-s3';
import { S3ObjectStore, type SearchHit, type SearchRequest } from '@repo/search';
import { indexPending, search } from '@repo/search/engine';

const bucket = (): string => {
  const value = process.env['MAIL_BUCKET'];
  if (!value) throw new Error('MAIL_BUCKET is not set');
  return value;
};

const store = new S3ObjectStore(new S3Client({}), bucket());

/**
 * Invoked only by the API Lambda, which has already decided the tenant and the mailboxes the
 * caller may read. It is never behind an HTTP route.
 */
export const searchHandler = async (request: SearchRequest): Promise<{ hits: SearchHit[] }> => ({
  hits: await search({ store }, request),
});

/** Scheduled: turns the pending documents into Parquet. */
export const indexerHandler = async () => {
  const result = await indexPending(store);
  console.log(JSON.stringify({ message: 'indexed', ...result }));
  return result;
};
