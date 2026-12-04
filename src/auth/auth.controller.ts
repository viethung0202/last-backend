import { Body, Controller, Ip, Post } from '@nestjs/common';
import { AuthService } from './auth.service';
import { RateLimiter } from './rate-limit';

const WINDOW = 15 * 60_000;

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly limits: RateLimiter,
  ) {}

  @Post('register')
  register(@Body() body: { email?: string; password?: string; name?: string }) {
    return this.auth.register(body);
  }

  // same brute-force limit as storefront accounts: 5 failed tries per email, 30 per IP, per 15 minutes
  @Post('login')
  async login(@Body() body: { email?: string; password?: string }, @Ip() ip: string) {
    const byEmail = `merchant-login:${String(body.email ?? '').trim().toLowerCase()}`;
    const byIp = `merchant-login-ip:${ip}`;
    await this.limits.assertNotLimited(byEmail, 5, WINDOW);
    await this.limits.assertNotLimited(byIp, 30, WINDOW);
    try {
      const session = await this.auth.login(body);
      await this.limits.clearHits(byEmail);
      return session;
    } catch (e) {
      await this.limits.recordHit(byEmail);
      await this.limits.recordHit(byIp);
      throw e;
    }
  }

  @Post('forgot')
  async forgot(@Body() body: { email?: string }, @Ip() ip: string) {
    await this.limits.limit(`merchant-forgot:${String(body.email ?? '').trim().toLowerCase()}`, 3, 60 * 60_000);
    await this.limits.limit(`merchant-forgot-ip:${ip}`, 10, 60 * 60_000);
    return this.auth.forgot(body.email);
  }

  @Post('reset')
  async reset(@Body() body: { token?: string; password?: string }) {
    const session = await this.auth.reset(body.token, body.password);
    await this.limits.clearHits(`merchant-login:${session.user.email}`);
    return session;
  }
}
