import { BadRequestException, HttpException } from '@nestjs/common';
import { passwordFingerprint, readLink, signLink } from './account-links';
import { assertNotLimited, clearHits, recordHit } from '../auth/rate-limit';
import { readState, startUrl } from './google';

describe('account links', () => {
  it('round-trips and pins a reset link to the password it was issued for', () => {
    const link = readLink(signLink('c1', 'reset', 60, 'hash-A'), 'reset');
    expect(link.sub).toBe('c1');
    expect(link.ph).toBe(passwordFingerprint('hash-A'));
    expect(link.ph).not.toBe(passwordFingerprint('hash-B')); // after the reset the same link no longer matches
  });

  it('rejects tampered, expired or wrong-purpose links', () => {
    const token = signLink('c1', 'verify', 60);
    const [body, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'c2', purpose: 'verify', exp: 9e9 })).toString('base64url');
    for (const bad of [`${forged}.${sig}`, `${body}.x${sig.slice(1)}`, signLink('c1', 'verify', -1), 'junk', undefined]) {
      expect(() => readLink(bad, 'verify')).toThrow(BadRequestException);
    }
    expect(() => readLink(token, 'reset')).toThrow(BadRequestException);
  });
});

describe('rate limit', () => {
  it('blocks after max hits and clears on success', () => {
    const key = `test:${Math.random()}`;
    for (let i = 0; i < 5; i++) recordHit(key);
    expect(() => assertNotLimited(key, 5, 60_000)).toThrow(HttpException);
    clearHits(key);
    expect(() => assertNotLimited(key, 5, 60_000)).not.toThrow();
  });
});

describe('google sign-in state', () => {
  beforeAll(() => {
    process.env.GOOGLE_CLIENT_ID = 'cid';
    process.env.GOOGLE_CLIENT_SECRET = 'secret';
  });
  it('only completes in the browser that started it, for the store it started from', () => {
    const { url, nonce } = startUrl({ store: 'linh-studio' });
    const state = new URL(url).searchParams.get('state')!;
    expect(readState(state, nonce).store).toBe('linh-studio');
    expect(() => readState(state, 'other-browser-nonce')).toThrow(BadRequestException);
    expect(() => readState(state, undefined)).toThrow(BadRequestException);
    const [body, sig] = state.split('.');
    const swapped = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), store: 'evil' })).toString('base64url');
    expect(() => readState(`${swapped}.${sig}`, nonce)).toThrow(BadRequestException);
  });

  it('carries the merchant admin target', () => {
    const { url, nonce } = startUrl({ admin: true });
    const st = readState(new URL(url).searchParams.get('state'), nonce);
    expect(st.admin).toBe(true);
    expect(st.store).toBeUndefined();
  });
});

describe('merchant links', () => {
  it('are not interchangeable with shopper links', () => {
    expect(() => readLink(signLink('u1', 'admin-reset', 60, 'h'), 'reset')).toThrow(BadRequestException);
    expect(() => readLink(signLink('c1', 'google', 60), 'admin-google')).toThrow(BadRequestException);
    expect(readLink(signLink('u1', 'admin-reset', 60, 'h'), 'admin-reset').ph).toBe(passwordFingerprint('h'));
  });
});
