import { BadRequestException, Body, Controller, Get, Ip, NotFoundException, Param, Post } from '@nestjs/common';
import { RateLimiter } from '../auth/rate-limit';
import { PrismaService } from '../prisma/prisma.service';

const APP_HANDLE = 'product-reviews';
const HOUR = 60 * 60_000;

// Backend of the demo "Product Reviews" app (public/demo-apps/reviews.html). It plays the third-party
// app's own server: called from the sandboxed iframe (no cookies), so anyone can read and post, and it
// only answers for stores that have the app installed.
// ponytail: no moderation screen; the merchant uninstalls the app (or we add an admin list) if spam shows up.
@Controller('app-api/reviews/:shop/:productId')
export class ReviewsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: RateLimiter,
  ) {}

  @Get()
  async list(@Param('shop') shop: string, @Param('productId') productId: string) {
    const { storeId } = await this.target(shop, productId);
    const where = { storeId, productId };
    const [stats, reviews] = await Promise.all([
      this.prisma.appReview.aggregate({ where, _avg: { rating: true }, _count: true }),
      this.prisma.appReview.findMany({ where, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, name: true, rating: true, body: true, createdAt: true } }),
    ]);
    return { average: stats._avg.rating ? Math.round(stats._avg.rating * 10) / 10 : null, count: stats._count, reviews };
  }

  @Post()
  async create(@Param('shop') shop: string, @Param('productId') productId: string, @Body() body: { name?: unknown; rating?: unknown; body?: unknown }, @Ip() ip: string) {
    const { storeId } = await this.target(shop, productId);
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
    const text = typeof body.body === 'string' ? body.body.trim().slice(0, 1000) : '';
    const rating = Number(body.rating);
    if (!name) throw new BadRequestException('Enter your name');
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new BadRequestException('Rating must be 1 to 5 stars');
    if (text.length < 3) throw new BadRequestException('Write a few words about the product');
    await this.limits.limit(`review:${ip}`, 10, HOUR);
    return this.prisma.appReview.create({ data: { storeId, productId, name, rating, body: text }, select: { id: true, name: true, rating: true, body: true, createdAt: true } });
  }

  // an active product of a store that installed the app
  private async target(shop: string, productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, status: 'ACTIVE', store: { slug: shop, apps: { some: { app: { handle: APP_HANDLE } } } } },
      select: { storeId: true },
    });
    if (!product) throw new NotFoundException('Product not found or the Reviews app is not installed');
    return product;
  }
}
