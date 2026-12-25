import { BadRequestException, Body, Controller, Get, Logger, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { hashPassword } from './password';
import { TokenService } from './token.service';
import { PrismaService } from '../prisma/prisma.service';
import { readLink, signLink } from './account-links';
import { googleEnabled, profileFromCode, readState, startUrl, STATE_COOKIE, stateCookie } from './google';

const adminUrl = () => (process.env.ADMIN_URL ?? 'http://localhost:5199').replace(/\/$/, '');

// Google sends the merchant back here, then to the admin with a 2-minute one-purpose code that the app trades
// for a session (POST .../exchange), so no token sits in a URL for long.
@Controller('auth/google')
export class GoogleCallbackController {
  private readonly log = new Logger('GoogleSignIn');
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
  ) {}

  @Get('enabled')
  enabled() {
    return { enabled: googleEnabled() };
  }

  @Get('start')
  start(@Res() res: Response) {
    const { url, nonce } = startUrl();
    res.cookie(STATE_COOKIE, nonce, stateCookie());
    res.redirect(url);
  }

  @Post('exchange')
  async exchange(@Body() body: { code?: string }) {
    const link = readLink(body.code, 'admin-google');
    const user = await this.prisma.user.findUnique({ where: { id: link.sub } });
    if (!user) throw new BadRequestException('This link is invalid or has expired');
    if (user.disabledAt) throw new UnauthorizedException('This account has been locked. Contact the platform.');
    const publicUser = { id: user.id, email: user.email, name: user.name };
    return { user: publicUser, token: this.tokens.sign({ ...publicUser, passwordHash: user.passwordHash }) };
  }

  @Get('callback')
  async callback(@Query('code') code: string, @Query('state') state: string, @Req() req: Request, @Res() res: Response) {
    const cookie = /(?:^|;\s*)hula_g_state=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    res.clearCookie(STATE_COOKIE, { path: '/auth/google' });
    const back = `${adminUrl()}/#/google/`;
    try {
      readState(state, cookie);
      const google = await profileFromCode(code);
      // Google vouches for the email: sign into the merchant account with it, or open one. The random password
      // is never told to anyone; "Forgot password" sets a real one if the merchant wants email sign-in too.
      const user =
        (await this.prisma.user.findUnique({ where: { email: google.email } })) ??
        (await this.prisma.user.create({ data: { email: google.email, name: google.name, passwordHash: hashPassword(randomBytes(24).toString('base64url')) } }));
      return res.redirect(back + signLink(user.id, 'admin-google', 120));
    } catch (e) {
      this.log.warn(`Google sign-in failed: ${(e as Error).message}`);
      res.redirect(`${back}error`);
    }
  }
}
