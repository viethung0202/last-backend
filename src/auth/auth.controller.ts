import { Body, Controller, Ip, Post } from '@nestjs/common';
import { AuthService } from './auth.service';
import { assertNotLimited, clearHits, limit, recordHit } from './rate-limit';

const WINDOW = 15 * 60_000;

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  register(@Body() body: { email?: string; password?: string; name?: string }) {
    return this.auth.register(body);
  }

  // same brute-force limit as storefront accounts: 5 failed tries per email, 30 per IP, per 15 minutes
  @Post('login')
  async login(@Body() body: { email?: string; password?: string }, @Ip() ip: string) {
    const byEmail = `merchant-login:${String(body.email ?? '').trim().toLowerCase()}`;
    const byIp = `merchant-login-ip:${ip}`;
    assertNotLimited(byEmail, 5, WINDOW);
    assertNotLimited(byIp, 30, WINDOW);
    try {
      const session = await this.auth.login(body);
      clearHits(byEmail);
      return session;
    } catch (e) {
      recordHit(byEmail);
      recordHit(byIp);
      throw e;
    }
  }

  @Post('forgot')
  forgot(@Body() body: { email?: string }, @Ip() ip: string) {
    limit(`merchant-forgot:${String(body.email ?? '').trim().toLowerCase()}`, 3, 60 * 60_000);
    limit(`merchant-forgot-ip:${ip}`, 10, 60 * 60_000);
    return this.auth.forgot(body.email);
  }

  @Post('reset')
  async reset(@Body() body: { token?: string; password?: string }) {
    const session = await this.auth.reset(body.token, body.password);
    clearHits(`merchant-login:${session.user.email}`);
    return session;
  }
}
