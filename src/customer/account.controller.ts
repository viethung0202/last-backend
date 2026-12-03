import { BadRequestException, Body, ConflictException, Controller, Get, Headers, Post, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Customer, OrderStatus } from '@prisma/client';
import { hashPassword, verifyPassword } from '../auth/password';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentStore } from '../store/current-store.decorator';
import { TenantGuard } from '../store/tenant.guard';

type Store = { id: string };
type Credentials = { email?: string; password?: string; name?: string };

// Storefront shopper accounts (one per store + email, like Shopify customer accounts).
// ponytail: no email verification / password reset / login rate limit yet; add with an email provider.
@Controller('stores/:storeSlug/account')
@UseGuards(TenantGuard)
export class AccountController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
  ) {}

  @Post('register')
  async register(@CurrentStore() store: Store, @Body() body: Credentials) {
    const email = this.email(body.email);
    const password = body.password ?? '';
    const name = body.name?.trim();
    if (password.length < 8) throw new BadRequestException('Password must be at least 8 characters');
    if (!name) throw new BadRequestException('Name is required');
    const existing = await this.prisma.customer.findUnique({ where: { storeId_email: { storeId: store.id, email } } });
    if (existing?.passwordHash) throw new ConflictException('An account with this email already exists. Sign in instead.');
    // a guest checkout already created this customer: turn it into an account. passwordSetAt hides the
    // guest-era orders, since nobody has proven they own this email address
    const data = { name, passwordHash: hashPassword(password), passwordSetAt: new Date() };
    const customer = existing
      ? await this.prisma.customer.update({ where: { id: existing.id }, data })
      : await this.prisma.customer.create({ data: { storeId: store.id, email, ...data } });
    return this.session(customer);
  }

  @Post('login')
  async login(@CurrentStore() store: Store, @Body() body: Credentials) {
    const email = this.email(body.email);
    const customer = await this.prisma.customer.findUnique({ where: { storeId_email: { storeId: store.id, email } } });
    if (!customer?.passwordHash || !verifyPassword(body.password ?? '', customer.passwordHash)) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return this.session(customer);
  }

  @Get()
  async me(@CurrentStore() store: Store, @Headers('authorization') header?: string) {
    const [type, token] = header?.split(' ') ?? [];
    if (type !== 'Bearer' || !token) throw new UnauthorizedException('Sign in first');
    const { id } = this.tokens.verify(token, 'customer');
    // the token must belong to this store's customer, not a shopper of another store
    const customer = await this.prisma.customer.findFirst({
      where: { id, storeId: store.id, passwordHash: { not: null } },
      select: { id: true, email: true, name: true, passwordSetAt: true, companyName: true, b2bDiscount: true },
    });
    if (!customer) throw new UnauthorizedException('Sign in first');
    const orders = await this.prisma.order.findMany({
      where: { customerId: customer.id, status: { not: OrderStatus.DRAFT }, createdAt: { gte: customer.passwordSetAt ?? new Date() } },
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

  private session(customer: Customer) {
    const user = { id: customer.id, email: customer.email, name: customer.name };
    return { customer: this.publicCustomer(customer), token: this.tokens.sign(user, 'customer') };
  }

  // b2bDiscount lets the storefront show wholesale prices; checkout re-prices on the server anyway
  private publicCustomer(c: Pick<Customer, 'id' | 'email' | 'name' | 'companyName' | 'b2bDiscount'>) {
    return { id: c.id, email: c.email, name: c.name, companyName: c.companyName, b2bDiscount: c.b2bDiscount };
  }

  private email(value?: string) {
    const email = value?.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Valid email is required');
    return email;
  }
}
