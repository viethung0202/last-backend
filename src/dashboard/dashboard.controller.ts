import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { OrderStatus, PaymentStatus, ProductStatus } from '@prisma/client';
import { MerchantAuthGuard } from '../auth/merchant-auth.guard';
import { StoreMemberGuard } from '../auth/store-member.guard';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentStore } from '../store/current-store.decorator';
import { TenantGuard } from '../store/tenant.guard';

const LOW_STOCK = 5;
const RANGES = [7, 30, 90];
// day buckets in shop time; ponytail: one fixed zone (all demo shops are in VN), per-store timezone if that changes
const dayKey = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });

@Controller('stores/:storeSlug/dashboard')
@UseGuards(TenantGuard, MerchantAuthGuard, StoreMemberGuard)
export class DashboardController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async summary(@CurrentStore() store: { id: string }, @Query('days') daysParam?: string) {
    const storeId = store.id;
    const days = RANGES.includes(Number(daysParam)) ? Number(daysParam) : 30;
    const since = new Date(Date.now() - (days - 1) * 86400000);
    since.setHours(0, 0, 0, 0);
    const [products, activeProducts, orders, pendingOrders, toFulfill, customers, revenue, lowStock, recentOrders, rangeOrders] =
      await Promise.all([
        this.prisma.product.count({ where: { storeId } }),
        this.prisma.product.count({ where: { storeId, status: ProductStatus.ACTIVE } }),
        this.prisma.order.count({ where: { storeId, status: { not: OrderStatus.DRAFT } } }),
        this.prisma.order.count({ where: { storeId, status: OrderStatus.PENDING } }),
        this.prisma.order.count({ where: { storeId, status: OrderStatus.PAID } }),
        this.prisma.customer.count({ where: { storeId } }),
        // money actually collected: VNPAY confirmed by IPN, COD on delivery
        this.prisma.payment.aggregate({
          where: { status: PaymentStatus.SUCCEEDED, order: { storeId } },
          _sum: { amount: true },
        }),
        this.prisma.productVariant.findMany({
          where: { product: { storeId, status: ProductStatus.ACTIVE }, stock: { lte: LOW_STOCK } },
          select: { id: true, stock: true, product: { select: { id: true, name: true } } },
          orderBy: { stock: 'asc' },
          take: 5,
        }),
        this.prisma.order.findMany({
          where: { storeId, status: { not: OrderStatus.DRAFT } },
          orderBy: { createdAt: 'desc' },
          take: 5,
          include: { payments: true },
        }),
        // ponytail: sums in JS over the range's orders; a GROUP BY date query if a store has thousands per range
        this.prisma.order.findMany({
          where: { storeId, createdAt: { gte: since }, status: { notIn: [OrderStatus.DRAFT, OrderStatus.CANCELLED] } },
          select: { createdAt: true, total: true },
        }),
      ]);
    const series = new Map<string, { date: string; sales: number; orders: number }>();
    for (let i = 0; i < days; i++) {
      const date = dayKey(new Date(since.getTime() + i * 86400000 + 43200000));
      series.set(date, { date, sales: 0, orders: 0 });
    }
    for (const o of rangeOrders) {
      const day = series.get(dayKey(o.createdAt));
      if (day) {
        day.sales += Number(o.total);
        day.orders += 1;
      }
    }
    return {
      products,
      activeProducts,
      orders,
      pendingOrders,
      toFulfill,
      customers,
      revenue: revenue._sum.amount ?? '0',
      lowStock,
      recentOrders,
      days,
      series: [...series.values()],
    };
  }
}
