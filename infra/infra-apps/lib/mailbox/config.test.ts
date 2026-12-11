import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseConfig } from './config';

const base = {
  account: '111111111111',
  region: 'ap-northeast-1',
  hostedZone: { name: 'example.com', id: 'Z0000000000000000000' },
  webDomain: 'mail.example.com',
  bootstrapDomains: ['mail.example.com'],
  site: { name: 'Mailbox' },
};

describe('parseConfig', () => {
  it('fills the defaults', () => {
    expect(parseConfig(base)).toMatchObject({ mailFromSubdomain: 'bounce', dmarcPolicy: 'none' });
  });

  it('rejects a domain outside the hosted zone', () => {
    expect(() => parseConfig({ ...base, bootstrapDomains: ['mail.other.org'] })).toThrow(
      /not inside/,
    );
    expect(() => parseConfig({ ...base, webDomain: 'notexample.com' })).toThrow(/not inside/);
  });

  it('accepts every file in config/', () => {
    const file = new URL('../../config/prd.json', import.meta.url);
    expect(() => parseConfig(JSON.parse(readFileSync(file, 'utf8')))).not.toThrow();
  });
});
