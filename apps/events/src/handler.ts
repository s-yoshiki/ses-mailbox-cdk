import type { MailStore } from '@repo/mail-store';
import type { SQSBatchResponse, SQSEvent } from 'aws-lambda';
import { applyEvent, type SesEvent } from './events';

const eventOf = (body: string): SesEvent => {
  const parsed = JSON.parse(body) as { Message?: unknown };
  return (typeof parsed.Message === 'string' ? JSON.parse(parsed.Message) : parsed) as SesEvent;
};

/** Handles a batch of SES delivery events from SQS; a failed record is retried on its own. */
export function createHandler(deps: { store: MailStore }) {
  return async (event: SQSEvent): Promise<SQSBatchResponse> => {
    const batchItemFailures: SQSBatchResponse['batchItemFailures'] = [];
    for (const record of event.Records) {
      try {
        const outcome = await applyEvent(eventOf(record.body), deps);
        if (outcome === 'unknown-message') {
          console.warn(JSON.stringify({ msg: 'event for a message that was not sent here' }));
        }
      } catch (error) {
        console.error(
          JSON.stringify({ msg: 'event failed', id: record.messageId, error: String(error) }),
        );
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures };
  };
}
