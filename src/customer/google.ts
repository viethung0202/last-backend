import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

// "Sign in with Google" (OpenID Connect authorization-code flow) without an SDK.
// Every store shares ONE redirect URI on the API (stores live on many domains, Google allows no wildcards):
// storefront -> GET /stores/:slug/account/google/start -> Google -> GET /auth/google/callback -> back to the store.
// The merchant admin uses the same redirect URI: GET /auth/google/start -> Google -> callback -> back to ADMIN_URL.
export type GoogleProfile = { sub: string; email: string; name: string };
// store = a storefront shopper signing in to that store; admin = a merchant signing in to the admin
type State = { store?: string; admin?: boolean; nonce: string; exp: number };

export const STATE_COOKIE = 'hula_g_state';
export const stateCookie = () => ({ httpOnly: true, sameSite: 'lax' as const, secure: (process.env.PUBLIC_API_URL ?? '').startsWith('https://'), maxAge: 600_000, path: '/auth/google' });

function config() {
  const id = process.env.GOOGLE_CLIENT_ID;
  const secret = process.env.GOOGLE_CLIENT_SECRET;
  if (!id || !secret) throw new ServiceUnavailableException('Google sign-in is not configured');
  // PUBLIC_API_URL: this API as the browser reaches it, e.g. http://localhost:3999 (must match the Google console)
  const redirectUri = `${(process.env.PUBLIC_API_URL ?? 'http://localhost:3000').replace(/\/$/, '')}/auth/google/callback`;
  return { id, secret, redirectUri };
}

export const googleEnabled = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

const key = () => `${process.env.JWT_SECRET ?? 'dev-secret-change-me'}:google-state`;
const mac = (body: string) => createHmac('sha256', key()).update(body).digest('base64url');

// state = signed {store, nonce}; the nonce is also put in a cookie on the API domain, so a callback
// only completes in the browser that started it (no login CSRF).
export function startUrl(target: { store: string } | { admin: true }) {
  const { id, redirectUri } = config();
  const nonce = randomBytes(16).toString('base64url');
  const body = Buffer.from(JSON.stringify({ ...target, nonce, exp: Math.floor(Date.now() / 1000) + 600 } satisfies State)).toString('base64url');
  const params = new URLSearchParams({
    client_id: id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: `${body}.${mac(body)}`,
    prompt: 'select_account',
  });
  return { url: `https://accounts.google.com/o/oauth2/v2/auth?${params}`, nonce };
}

export function readState(state: unknown, cookieNonce: string | undefined): State {
  const invalid = new BadRequestException('Google sign-in expired. Try again.');
  if (typeof state !== 'string' || !cookieNonce) throw invalid;
  const [body, sig] = state.split('.');
  if (!body || !sig) throw invalid;
  const a = Buffer.from(sig);
  const b = Buffer.from(mac(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw invalid;
  const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as State;
  if (parsed.exp < Date.now() / 1000 || parsed.nonce !== cookieNonce) throw invalid;
  return parsed;
}

// The ID token comes straight from Google's token endpoint over TLS, so per OpenID Connect its
// signature check may be skipped; the claims are still checked.
// GOOGLE_TOKEN_URL overrides the endpoint for tests (a local mock), like GHN_API_URL.
export async function profileFromCode(code: unknown): Promise<GoogleProfile> {
  if (typeof code !== 'string' || !code) throw new BadRequestException('Google sign-in was cancelled');
  const { id, secret, redirectUri } = config();
  const res = await fetch(process.env.GOOGLE_TOKEN_URL ?? 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
  });
  const data = (await res.json().catch(() => null)) as { id_token?: string } | null;
  if (!res.ok || !data?.id_token) throw new BadRequestException('Google sign-in failed');
  const claims = JSON.parse(Buffer.from(data.id_token.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
  const issuerOk = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
  if (!issuerOk || claims.aud !== id || Number(claims.exp) < Date.now() / 1000) throw new BadRequestException('Google sign-in failed');
  if (claims.email_verified !== true || typeof claims.email !== 'string') throw new BadRequestException('Your Google account has no verified email');
  return { sub: String(claims.sub), email: claims.email.toLowerCase(), name: typeof claims.name === 'string' && claims.name ? claims.name : claims.email.split('@')[0] };
}
