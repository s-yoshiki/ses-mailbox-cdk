import { describe, expect, it } from 'vitest';
import { looksLikeAddress, parseAddressList, quoteBody, replySubject } from './addresses';
import { challengeOf } from './pkce';
import { mailDocument } from './html';

describe('parseAddressList', () => {
  it('splits on commas, semicolons and newlines and unwraps names', () => {
    expect(parseAddressList('a@x.com, Bob <b@y.org>;\n c@z.net ,,')).toEqual([
      'a@x.com',
      'b@y.org',
      'c@z.net',
    ]);
  });
  it('checks the shape of an address', () => {
    expect(looksLikeAddress('a@x.com')).toBe(true);
    expect(looksLikeAddress('a@x')).toBe(false);
    expect(looksLikeAddress('a b@x.com')).toBe(false);
  });
});

describe('reply', () => {
  it('adds Re: once', () => {
    expect(replySubject('見積')).toBe('Re: 見積');
    expect(replySubject('RE: 見積')).toBe('RE: 見積');
  });
  it('quotes every line', () => {
    expect(quoteBody('a\nb', 'x@y.z', '2026-12-01T00:00:00Z')).toContain('> a\n> b');
  });
});

describe('PKCE', () => {
  it('matches the RFC 7636 example', async () => {
    expect(await challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });
});

describe('mailDocument', () => {
  it('allows no network and no scripts', () => {
    const doc = mailDocument('<img src="https://tracker.example/p.gif"><script>alert(1)</script>');
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain('img-src data:');
    expect(doc).not.toMatch(/script-src/);
  });
});
