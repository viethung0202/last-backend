import { BadRequestException, Body, ConflictException, Controller, Get, Headers, Ip, Logger, Post, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { googleEnabled, startUrl, STATE_COOKIE, stateCookie } from './google';
import { Customer, OrderStatus } from '@prisma/client';
import { hashPassword, verifyPassword } from '../auth/password';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentStore } from '../store/current-store.decorator';
import { TenantGuard } from '../store/tenant.guard';
import { RateLimiter } from '../auth/rate-limit';
import { sendMail } from '../mail/mail';
import { passwordFingerprint, readLink, signLink, storeUrl } from './account-links';

type Store = { id: string; name: string; slug: string; theme?: unknown };
const MIN = 60_000;
type Credentials = { email?: string; password?: string; name?: string };

// Storefront shopper accounts (one per store + email, like Shopify customer accounts).
// Login: 5 failed tries per email / 30 per IP in 15 minutes. Forgot password and email verification send
// signed links (account-links.ts). Verifying the email unlocks orders placed as a guest before registering.
// ponytail: issued session tokens stay valid until they expire (7 days) after a password reset; add a token version if that matters.
@Controller('stores/:storeSlug/account')
@UseGuards(TenantGuard)
export class AccountController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly limits: RateLimiter,
  ) {}

  @Post('register')
  async register(@CurrentStore() store: Store, @Body() body: Credentials) {
    const email = this.email(body.email);
    const password = body.password ?? '';
    const name = body.name?.trim();
    if (password.length < 8) throw new BadRequestException('Password must be at least 8 characters');
    if (!name) throw new BadRequestException('Name is required');
    const existing = await this.prisma.customer.findUnique({ where: { storeId_email: { storeId: store.id, email } } });
    if (existing?.passwordSetAt) throw new ConflictException('An account with this email already exists. Sign in instead.');
    // a guest checkout already created this customer: turn it into an account. passwordSetAt hides the
    // guest-era orders, since nobody has proven they own this email address
    const data = { name, passwordHash: hashPassword(password), passwordSetAt: new Date() };
    const customer = existing
      ? await this.prisma.customer.update({ where: { id: existing.id }, data })
      : await this.prisma.customer.create({ data: { storeId: store.id, email, ...data } });
    this.sendVerify(store, customer);
    return this.session(customer);
  }

  @Post('login')
  async login(@CurrentStore() store: Store, @Body() body: Credentials, @Ip() ip: string) {
    const email = this.email(body.email);
    const byEmail = `login:${store.id}:${email}`;
    const byIp = `login-ip:${ip}`;
    await this.limits.assertNotLimited(byEmail, 5, 15 * MIN);
    await this.limits.assertNotLimited(byIp, 30, 15 * MIN);
    const customer = await this.prisma.customer.findUnique({ where: { storeId_email: { storeId: store.id, email } } });
    if (!customer?.passwordHash || !verifyPassword(body.password ?? '', customer.passwordHash)) {
      await this.limits.recordHit(byEmail);
      await this.limits.recordHit(byIp);
      throw new UnauthorizedException('Invalid email or password');
    }
    await this.limits.clearHits(byEmail);
    return this.session(customer);
  }

  // storefront shows the Google button only when the platform has Google credentials
  @Get('google/enabled')
  google() {
    return { enabled: googleEnabled() };
  }

  // full-page navigation from the storefront: off to Google (see google.ts)
  @Get('google/start')
  googleStart(@CurrentStore() store: Store, @Res() res: Response) {
    const { url, nonce } = startUrl({ store: store.slug });
    res.cookie(STATE_COOKIE, nonce, stateCookie());
    res.redirect(url);
  }

  // the storefront trades the short-lived code from the callback redirect for a session
  @Post('google/exchange')
  async googleExchange(@CurrentStore() store: Store, @Body() body: { code?: string }) {
    const link = readLink(body.code, 'google');
    const customer = await this.prisma.customer.findFirst({ where: { id: link.sub, storeId: store.id, passwordSetAt: { not: null } } });
    if (!customer) throw new BadRequestException('This link is invalid or has expired');
    return this.session(customer);
  }

  // Always the same answer, so the form can't be used to find out who has an account here.
  @Post('forgot')
  async forgot(@CurrentStore() store: Store, @Body() body: Credentials, @Ip() ip: string) {
    const email = this.email(body.email);
    await this.limits.limit(`forgot:${store.id}:${email}`, 3, 60 * MIN);
    await this.limits.limit(`forgot-ip:${ip}`, 10, 60 * MIN);
    const customer = await this.prisma.customer.findUnique({ where: { storeId_email: { storeId: store.id, email } } });
    // also for Google-only accounts (no password yet): the link lets them set one
    if (customer?.passwordSetAt) {
      const link = `${await storeUrl(this.prisma, store)}/#/account/reset/${signLink(customer.id, 'reset', 3600, customer.passwordHash)}`;
      const vi = this.vi(store);
      this.mail(
        email,
        vi ? `Đặt lại mật khẩu tại ${store.name}` : `Reset your password at ${store.name}`,
        vi
          ? `Chào ${customer.name},\n\nBấm vào link dưới đây để đặt mật khẩu mới (hiệu lực 1 giờ, dùng được một lần):\n${link}\n\nNếu bạn không yêu cầu, hãy bỏ qua email này.`
          : `Hi ${customer.name},\n\nOpen this link to choose a new password (valid for 1 hour, works once):\n${link}\n\nIf you didn't ask for this, ignore this email.`,
      );
    }
    return { ok: true };
  }

  @Post('reset')
  async reset(@CurrentStore() store: Store, @Body() body: { token?: string; password?: string }) {
    const link = readLink(body.token, 'reset');
    const password = body.password ?? '';
    if (password.length < 8) throw new BadRequestException('Password must be at least 8 characters');
    const customer = await this.prisma.customer.findFirst({ where: { id: link.sub, storeId: store.id, passwordSetAt: { not: null } } });
    // a used link no longer matches: the password hash it was issued for has changed
    if (!customer || passwordFingerprint(customer.passwordHash) !== link.ph) throw new BadRequestException('This link is invalid or has expired');
    // the link arrived by email, which also proves the address
    const updated = await this.prisma.customer.update({
      where: { id: customer.id },
      data: { passwordHash: hashPassword(password), emailVerifiedAt: customer.emailVerifiedAt ?? new Date() },
    });
    await this.limits.clearHits(`login:${store.id}:${customer.email}`);
    return this.session(updated);
  }

  @Post('verify')
  async verify(@CurrentStore() store: Store, @Body() body: { token?: string }) {
    const link = readLink(body.token, 'verify');
    const customer = await this.prisma.customer.findFirst({ where: { id: link.sub, storeId: store.id, passwordSetAt: { not: null } } });
    if (!customer) throw new BadRequestException('This link is invalid or has expired');
    if (!customer.emailVerifiedAt) await this.prisma.customer.update({ where: { id: customer.id }, data: { emailVerifiedAt: new Date() } });
    return { ok: true };
  }

  @Post('verify/resend')
  async resendVerify(@CurrentStore() store: Store, @Headers('authorization') header?: string) {
    const customer = await this.signedIn(store, header);
    if (customer.emailVerifiedAt) return { ok: true };
    await this.limits.limit(`verify:${customer.id}`, 3, 60 * MIN);
    this.sendVerify(store, customer);
    return { ok: true };
  }

  @Get()
  async me(@CurrentStore() store: Store, @Headers('authorization') header?: string) {
    const customer = await this.signedIn(store, header);
    // unverified: only orders since registering; a verified email owner also sees earlier guest orders
    const since = customer.emailVerifiedAt ? undefined : { gte: customer.passwordSetAt ?? new Date() };
    const orders = await this.prisma.order.findMany({
      where: { customerId: customer.id, status: { not: OrderStatus.DRAFT }, createdAt: since },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        createdAt: true,
        status: true,
        total: true,
        items: { select: { productNameSnapshot: true, variantLabelSnapshot: true, quantity: true } },
      },
    });
    return { customer: this.publicCustomer(customer), orders };
  }

  private async signedIn(store: Store, header?: string) {
    const [type, token] = header?.split(' ') ?? [];
    if (type !== 'Bearer' || !token) throw new UnauthorizedException('Sign in first');
    const { id, pv } = this.tokens.verify(token, 'customer');
    // the token must belong to this store's customer, not a shopper of another store, and predate no password change
    const customer = await this.prisma.customer.findFirst({ where: { id, storeId: store.id, passwordSetAt: { not: null } } });
    if (!customer || !this.tokens.isCurrent(pv, customer.passwordHash)) throw new UnauthorizedException('Sign in first');
    return customer;
  }

  private sendVerify(store: Store, customer: Customer) {
    void storeUrl(this.prisma, store).then((url) => {
      const link = `${url}/#/account/verify/${signLink(customer.id, 'verify', 7 * 24 * 3600)}`;
      const vi = this.vi(store);
      this.mail(
        customer.email,
        vi ? `Xác nhận email tại ${store.name}` : `Confirm your email at ${store.name}`,
        vi
          ? `Chào ${customer.name},\n\nBấm vào link dưới đây để xác nhận email của bạn (hiệu lực 7 ngày):\n${link}\n\nSau khi xác nhận, các đơn bạn từng đặt bằng email này cũng hiện trong tài khoản.`
          : `Hi ${customer.name},\n\nOpen this link to confirm your email (valid for 7 days):\n${link}\n\nOnce confirmed, orders you placed earlier with this email show up in your account too.`,
      );
    });
  }

  // mail failures never fail the request (and never reveal whether the account exists)
  private mail(to: string, subject: string, text: string) {
    sendMail(to, subject, text).catch((e: Error) => new Logger('AccountMail').error(`mail to ${to} failed: ${e.message}`));
  }

  private vi(store: Store) {
    return (store.theme as { language?: string } | null)?.language !== 'en';
  }


  private session(customer: Customer) {
    const user = { id: customer.id, email: customer.email, name: customer.name, passwordHash: customer.passwordHash };
    return { customer: this.publicCustomer(customer), token: this.tokens.sign(user, 'customer') };
  }

  // b2bDiscount lets the storefront show wholesale prices; checkout re-prices on the server anyway
  private publicCustomer(c: Pick<Customer, 'id' | 'email' | 'name' | 'companyName' | 'b2bDiscount' | 'emailVerifiedAt'>) {
    return { id: c.id, email: c.email, name: c.name, companyName: c.companyName, b2bDiscount: c.b2bDiscount, emailVerified: Boolean(c.emailVerifiedAt) };
  }

  private email(value?: string) {
    const email = value?.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Valid email is required');
    return email;
  }
}
