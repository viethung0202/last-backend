import { BadRequestException, Body, Controller, Get, Logger, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { hashPassword } from '../auth/password';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { readLink, signLink, storeUrl } from './account-links';
import { googleEnabled, profileFromCode, readState, startUrl, STATE_COOKIE, stateCookie } from './google';

const adminUrl = () => (process.env.ADMIN_URL ?? 'http://localhost:5199').replace(/\/$/, '');

// Google sends every sign-in back here (one redirect URI for all stores and the admin). A shopper is found or
// created in that store and returned to the storefront; a merchant to the admin. Either way with a 2-minute
// one-purpose code that the app trades for a session (POST .../exchange), so no token sits in a URL for long.
@Controller('auth/google')
export class GoogleCallbackController {
  private readonly log = new Logger('GoogleSignIn');
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
  ) {}

  // merchant admin: same as the storefront's /stores/:slug/account/google/*
  @Get('enabled')
  enabled() {
    return { enabled: googleEnabled() };
  }

  @Get('start')
  start(@Res() res: Response) {
    const { url, nonce } = startUrl({ admin: true });
    res.cookie(STATE_COOKIE, nonce, stateCookie());
    res.redirect(url);
  }

  @Post('exchange')
  async exchange(@Body() body: { code?: string }) {
    const link = readLink(body.code, 'admin-google');
    const user = await this.prisma.user.findUnique({ where: { id: link.sub } });
    if (!user) throw new BadRequestException('This link is invalid or has expired');
    const publicUser = { id: user.id, email: user.email, name: user.name };
    return { user: publicUser, token: this.tokens.sign({ ...publicUser, passwordHash: user.passwordHash }) };
  }

  @Get('callback')
  async callback(@Query('code') code: string, @Query('state') state: string, @Req() req: Request, @Res() res: Response) {
    const cookie = /(?:^|;\s*)hula_g_state=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    res.clearCookie(STATE_COOKIE, { path: '/auth/google' });
    let back = ''; // where the app picks up the code: .../#/google/<code> (admin) or .../#/account/google/<code>
    try {
      const target = readState(state, cookie);
      if (target.admin) {
        back = `${adminUrl()}/#/google/`;
        const google = await profileFromCode(code);
        // Google vouches for the email: sign into the merchant account with it, or open one. The random password
        // is never told to anyone; "Forgot password" sets a real one if the merchant wants email sign-in too.
        const user =
          (await this.prisma.user.findUnique({ where: { email: google.email } })) ??
          (await this.prisma.user.create({ data: { email: google.email, name: google.name, passwordHash: hashPassword(randomBytes(24).toString('base64url')) } }));
        return res.redirect(back + signLink(user.id, 'admin-google', 120));
      }
      const store = await this.prisma.store.findUnique({ where: { slug: target.store ?? '' } });
      if (!store || store.status === 'SUSPENDED') throw new Error('store unavailable');
      back = `${await storeUrl(this.prisma, store)}/#/account/google/`;
      const google = await profileFromCode(code);
      // signs into (and verifies) an existing account with that email, or turns a guest-checkout customer into an account
      const existing = await this.prisma.customer.findUnique({ where: { storeId_email: { storeId: store.id, email: google.email } } });
      const now = new Date();
      const customer = existing
        ? await this.prisma.customer.update({
            where: { id: existing.id },
            data: { passwordSetAt: existing.passwordSetAt ?? now, emailVerifiedAt: existing.emailVerifiedAt ?? now },
          })
        : await this.prisma.customer.create({ data: { storeId: store.id, email: google.email, name: google.name, passwordSetAt: now, emailVerifiedAt: now } });
      res.redirect(back + signLink(customer.id, 'google', 120));
    } catch (e) {
      this.log.warn(`Google sign-in failed: ${(e as Error).message}`);
      // unknown store / tampered state: nowhere safe to send them but a plain message
      if (!back) return res.status(400).send('Google sign-in failed or expired. Go back and try again.');
      res.redirect(`${back}error`);
    }
  }
}
