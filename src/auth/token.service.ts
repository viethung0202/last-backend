import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';

export type AuthUser = {
  id: string;
  email: string;
  name: string;
};

export type TokenKind = 'merchant' | 'customer';

type TokenPayload = {
  sub: string;
  email: string;
  name: string;
  exp: number;
  pv?: string;
};

// AuthUser plus the password hash the token is tied to (null: account without a password, e.g. Google-only)
type Signable = AuthUser & { passwordHash: string | null };

function base64url(input: string | Buffer) {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

@Injectable()
export class TokenService {
  private readonly secret = process.env.JWT_SECRET ?? 'dev-secret-change-me';

  // kind 'customer' = storefront shopper: signed with a different key, so a shopper token is
  // never accepted where a merchant token is expected (and the other way round)
  // pv = password version: changing the password (reset link) ends every session issued before it,
  // checked by assertCurrent() wherever the account row is loaded anyway.
  sign(user: Signable, kind: TokenKind = 'merchant') {
    const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payload = base64url(
      JSON.stringify({
        sub: user.id,
        email: user.email,
        name: user.name,
        exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7,
        pv: this.passwordVersion(user.passwordHash),
      }),
    );
    const signature = this.signature(`${header}.${payload}`, kind);
    return `${header}.${payload}.${signature}`;
  }

  verify(token: string, kind: TokenKind = 'merchant'): AuthUser & { pv?: string } {
    const [header, payload, signature] = token.split('.');
    if (!header || !payload || !signature) {
      throw new UnauthorizedException('Invalid token');
    }

    const expected = this.signature(`${header}.${payload}`, kind);
    const actualBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    if (
      actualBuffer.length !== expectedBuffer.length ||
      !timingSafeEqual(actualBuffer, expectedBuffer)
    ) {
      throw new UnauthorizedException('Invalid token');
    }

    let data: TokenPayload;
    try {
      data = JSON.parse(
        Buffer.from(payload.replaceAll('-', '+').replaceAll('_', '/'), 'base64')
          .toString('utf8'),
      ) as TokenPayload;
    } catch {
      throw new UnauthorizedException('Invalid token');
    }
    if (data.exp < Math.floor(Date.now() / 1000)) {
      throw new UnauthorizedException('Token expired');
    }
    return { id: data.sub, email: data.email, name: data.name, pv: data.pv };
  }

  // the token was issued for the account's current password (tokens from before this check have no pv: also ended)
  isCurrent(pv: string | undefined, passwordHash: string | null) {
    return pv === this.passwordVersion(passwordHash);
  }

  // keyed hash of the password hash, so the token reveals nothing about it
  private passwordVersion(passwordHash: string | null) {
    return base64url(createHmac('sha256', `${this.secret}:pv`).update(passwordHash ?? '').digest()).slice(0, 12);
  }

  private signature(value: string, kind: TokenKind) {
    const key = kind === 'customer' ? `${this.secret}:customer` : this.secret;
    return base64url(createHmac('sha256', key).update(value).digest());
  }
}
