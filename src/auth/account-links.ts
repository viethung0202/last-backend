import { BadRequestException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'crypto';

// Signed one-purpose links for email (verify address, reset password); nothing stored in the DB.
// A reset link carries a fingerprint of the current password hash, so it stops working once used.
type Purpose = 'admin-reset' | 'admin-google';
type Link = { sub: string; purpose: Purpose; exp: number; ph?: string };

const key = () => `${process.env.JWT_SECRET ?? 'dev-secret-change-me'}:account-link`;
const mac = (body: string) => createHmac('sha256', key()).update(body).digest('base64url');
export const passwordFingerprint = (hash: string | null) => createHash('sha256').update(hash ?? '').digest('base64url').slice(0, 16);

export function signLink(subjectId: string, purpose: Purpose, ttlSeconds: number, passwordHash?: string | null) {
  const link: Link = { sub: subjectId, purpose, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  if (purpose === 'admin-reset') link.ph = passwordFingerprint(passwordHash ?? null);
  const body = Buffer.from(JSON.stringify(link)).toString('base64url');
  return `${body}.${mac(body)}`;
}

export function readLink(token: unknown, purpose: Purpose): Link {
  const invalid = new BadRequestException('This link is invalid or has expired');
  if (typeof token !== 'string') throw invalid;
  const [body, sig] = token.split('.');
  if (!body || !sig) throw invalid;
  const expected = Buffer.from(mac(body));
  const actual = Buffer.from(sig);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw invalid;
  let link: Link;
  try {
    link = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Link;
  } catch {
    throw invalid;
  }
  if (link.purpose !== purpose || link.exp < Date.now() / 1000) throw invalid;
  return link;
}
