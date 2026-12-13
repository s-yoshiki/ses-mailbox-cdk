import { parseSesNotification } from '@repo/mail-core';
import type { SQSBatchResponse, SQSEvent } from 'aws-lambda';
import { ingest, type RawMailStorage } from './ingest';
import type { MailStore } from '@repo/mail-store';
import type { SearchIndexWriter } from '@repo/search';

/** SNS wraps the SES notification in an envelope unless raw delivery is on. */
const notificationBody = (body: string): string => {
  const parsed = JSON.parse(body) as { Message?: unknown };
  return typeof parsed.Message === 'string' ? parsed.Message : body;
};

/**
 * Handles a batch from SQS. A failed record is reported on its own, so the rest of the batch is
 * not retried, and the failed one goes to the dead-letter queue after the queue's retries.
 */
export function createHandler(deps: {
  store: MailStore;
  storage: RawMailStorage;
  index?: SearchIndexWriter | undefined;
}) {
  return async (event: SQSEvent): Promise<SQSBatchResponse> => {
    const batchItemFailures: SQSBatchResponse['batchItemFailures'] = [];
    for (const record of event.Records) {
      try {
        const result = await ingest(parseSesNotification(notificationBody(record.body)), deps);
        if (result.unrouted.length > 0) {
          console.warn(JSON.stringify({ msg: 'unrouted recipients', recipients: result.unrouted }));
        }
      } catch (error) {
        console.error(
          JSON.stringify({ msg: 'ingest failed', id: record.messageId, error: String(error) }),
        );
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures };
  };
}
