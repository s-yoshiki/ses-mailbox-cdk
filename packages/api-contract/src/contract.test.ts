import { describe, expect, it } from 'vitest';
import {
  AddDomainSchema,
  ENDPOINTS,
  messageId,
  parseMessageId,
  pathOf,
  SendRequestSchema,
} from './index';

describe('message ids', () => {
  it('round-trips', () => {
    const id = messageId('2026-12-01T00:00:00.000Z', 'abc123');
    expect(parseMessageId(id)).toEqual({
      receivedAt: '2026-12-01T00:00:00.000Z',
      messageKey: 'abc123',
    });
  });

  it('rejects ids without both parts', () => {
    expect(parseMessageId('nope')).toBeUndefined();
    expect(parseMessageId('~key')).toBeUndefined();
    expect(parseMessageId('time~')).toBeUndefined();
  });
});

describe('pathOf', () => {
  it('fills and encodes parameters', () => {
    expect(pathOf('removeSuppression', { tenantId: 't1', address: 'a+b@example.com' })).toBe(
      '/api/tenants/t1/suppressions/a%2Bb%40example.com',
    );
  });

  it('throws for a missing parameter', () => {
    expect(() => pathOf('listMailboxes')).toThrow(/tenantId/);
  });

  it('has a unique method and path for every endpoint', () => {
    const keys = Object.values(ENDPOINTS).map((endpoint) => `${endpoint.method} ${endpoint.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('schemas', () => {
  it('requires a recipient and defaults cc and bcc', () => {
    expect(SendRequestSchema.safeParse({ to: [], subject: 's', text: 't' }).success).toBe(false);
    expect(SendRequestSchema.parse({ to: ['a@b.co'], subject: 's', text: 't' })).toMatchObject({
      cc: [],
      bcc: [],
    });
  });

  it('accepts only lower-case domain names', () => {
    expect(AddDomainSchema.safeParse({ domain: 'Mail.Example.com' }).success).toBe(false);
    expect(AddDomainSchema.safeParse({ domain: 'mail.example.com' }).success).toBe(true);
  });
});
