import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, UseGuards } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import { MerchantAuthGuard } from '../auth/merchant-auth.guard';
import { StoreMemberGuard } from '../auth/store-member.guard';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentStore } from '../store/current-store.decorator';
import { TenantGuard } from '../store/tenant.guard';
import { parseMetafields } from '../product/custom-fields';

const publicFields = {
  id: true,
  email: true,
  name: true,
  createdAt: true,
  companyName: true,
  taxCode: true,
  b2bDiscount: true,
  passwordSetAt: true,
  metafields: true,
} as const;

type B2bInput = { companyName?: string | null; taxCode?: string | null; b2bDiscount?: number | string | null; metafields?: unknown };

// Customers are created by checkout (one per store + email), see OrderService.
@Controller('stores/:storeSlug/customers')
@UseGuards(TenantGuard, MerchantAuthGuard, StoreMemberGuard)
export class CustomerController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async findAll(@CurrentStore() store: { id: string }) {
    const [customers, stats] = await Promise.all([
      this.prisma.customer.findMany({
        where: { storeId: store.id },
        select: { ...publicFields, _count: { select: { orders: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.order.groupBy({
        by: ['customerId'],
        where: { storeId: store.id, customerId: { not: null }, status: { not: OrderStatus.CANCELLED } },
        _sum: { total: true },
        _max: { createdAt: true },
      }),
    ]);
    const byCustomer = new Map(stats.map((row) => [row.customerId, row]));
    return customers.map(({ _count, ...customer }) => ({
      ...customer,
      orderCount: _count.orders,
      totalSpent: byCustomer.get(customer.id)?._sum.total ?? '0',
      lastOrderAt: byCustomer.get(customer.id)?._max.createdAt ?? null,
    }));
  }

  @Get(':customerId')
  async findOne(@CurrentStore() store: { id: string }, @Param('customerId') customerId: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, storeId: store.id },
      select: {
        ...publicFields,
        orders: { orderBy: { createdAt: 'desc' }, include: { items: true, payments: true } },
      },
    });
    if (!customer) {
      throw new NotFoundException('Customer not found');
    }
    return customer;
  }

  // B2B: a wholesale customer gets b2bDiscount % off every product at checkout (needs a storefront account)
  @Patch(':customerId')
  async update(@CurrentStore() store: { id: string }, @Param('customerId') customerId: string, @Body() body: B2bInput) {
    const data: { companyName?: string | null; taxCode?: string | null; b2bDiscount?: number | null; metafields?: Record<string, string | number | boolean> } = {};
    if (body.metafields !== undefined) data.metafields = await parseMetafields(this.prisma, store.id, 'CUSTOMER', body.metafields);
    if (body.companyName !== undefined) data.companyName = body.companyName?.trim().slice(0, 200) || null;
    if (body.taxCode !== undefined) data.taxCode = body.taxCode?.trim().slice(0, 50) || null;
    if (body.b2bDiscount !== undefined) {
      if (body.b2bDiscount === null || body.b2bDiscount === '') data.b2bDiscount = null;
      else {
        const pct = Number(body.b2bDiscount);
        if (!Number.isFinite(pct) || pct <= 0 || pct >= 100) throw new BadRequestException('Wholesale discount must be between 0 and 100%');
        data.b2bDiscount = Math.round(pct * 100) / 100;
      }
    }
    const { count } = await this.prisma.customer.updateMany({ where: { id: customerId, storeId: store.id }, data });
    if (!count) throw new NotFoundException('Customer not found');
    return this.prisma.customer.findUnique({ where: { id: customerId }, select: publicFields });
  }
}
