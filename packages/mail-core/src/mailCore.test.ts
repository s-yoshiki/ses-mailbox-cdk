import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addressLookupKeys,
  isJunk,
  normalizeAddress,
  parseMime,
  parseSesNotification,
  threadIdOf,
  tokenize,
} from './index';

const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url));

describe('addresses', () => {
  it('lower-cases and drops the +tag', () => {
    expect(normalizeAddress(' Team+Support@Mail.Example.com ')).toBe('team@mail.example.com');
  });

  it('looks up the exact address, the untagged one, then the catch-all', () => {
    expect(addressLookupKeys('Team+x@mail.example.com')).toEqual([
      'team+x@mail.example.com',
      'team@mail.example.com',
      '*@mail.example.com',
    ]);
  });
});

describe('tokenize', () => {
  it('splits Japanese into bi-grams and keeps Latin words whole', () => {
    expect(tokenize('打ち合わせ Meeting')).toBe('打ち ち合 合わ わせ meeting');
  });

  it('handles single characters and punctuation', () => {
    expect(tokenize('猫、犬!')).toBe('猫 犬');
  });
});

describe('parseMime', () => {
  it('decodes Japanese headers, the body and attachments', async () => {
    const mail = await parseMime(fixture('japanese-attachment.eml'), 'id');
    expect(mail.subject).toBe('請求書のご送付');
    expect(mail.from).toEqual({ name: '山田', address: 'yamada@example.org' });
    expect(mail.text).toContain('先月分の請求書');
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments[0]).toMatchObject({ filename: 'invoice.csv', contentType: 'text/csv' });
    expect(mail.tokens).toContain('請求');
  });

  it('puts a reply in the thread of the mail it answers', async () => {
    const first = await parseMime(fixture('japanese-attachment.eml'), 'a');
    const reply = await parseMime(fixture('reply.eml'), 'b');
    expect(reply.threadId).toBe(first.threadId);
    expect(reply.from?.address).toBe('team@mail.example.com');
  });

  it('makes up a message id when there is none', async () => {
    const mail = await parseMime(fixture('no-message-id.eml'), 'abc');
    expect(mail.messageId).toBe('<abc@generated.invalid>');
  });
});

describe('threadIdOf', () => {
  it('prefers the oldest reference, then the reply target, then the message', () => {
    expect(threadIdOf({ messageId: '<c>', inReplyTo: '<b>', references: ['<a>', '<b>'] })).toBe(
      threadIdOf({ messageId: '<a>', references: [] }),
    );
    expect(threadIdOf({ messageId: '<c>', inReplyTo: '<b>', references: [] })).toBe(
      threadIdOf({ messageId: '<b>', references: [] }),
    );
  });
});

describe('parseSesNotification', () => {
  const body = JSON.stringify({
    notificationType: 'Received',
    mail: { messageId: 'm1', timestamp: '2026-12-01T00:00:00Z', source: 'a@b.c' },
    receipt: {
      recipients: ['team@mail.example.com'],
      spfVerdict: { status: 'PASS' },
      dkimVerdict: { status: 'PASS' },
      dmarcVerdict: { status: 'FAIL' },
      spamVerdict: { status: 'PASS' },
      virusVerdict: { status: 'PASS' },
      action: { type: 'S3', bucketName: 'bkt', objectKey: 'raw/m1' },
    },
  });

  it('reads the verdicts and the stored object', () => {
    const receipt = parseSesNotification(body);
    expect(receipt).toMatchObject({ bucket: 'bkt', objectKey: 'raw/m1', dkim: 'PASS' });
    expect(isJunk(receipt)).toBe(true);
  });

  it('rejects a notification without a stored object', () => {
    expect(() => parseSesNotification('{"mail":{"messageId":"x"}}')).toThrow();
  });
});
