import { Body, Controller, Delete, Get, Headers, HttpCode, Put, Ip, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { OrderStatus, PaymentMethod, Prisma } from '@prisma/client';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthUser } from '../auth/token.service';
import { MerchantAuthGuard } from '../auth/merchant-auth.guard';
import { StoreMemberGuard } from '../auth/store-member.guard';
import { CurrentStore } from '../store/current-store.decorator';
import { TenantGuard } from '../store/tenant.guard';
import { OrderService } from './order.service';
import type { DraftInput } from './order.service';

@Controller('stores/:storeSlug/orders')
@UseGuards(TenantGuard)
export class OrderController {
  constructor(private readonly orders: OrderService) {}

  @Get()
  @UseGuards(MerchantAuthGuard, StoreMemberGuard)
  findAll(@CurrentStore() store: { id: string }) {
    return this.orders.findAllForStore(store.id);
  }

  @Post()
  createGuestOrder(
    @CurrentStore() store: { id: string; currency: string; b2bMinOrder: Prisma.Decimal },
    @Ip() ip: string,
    @Headers('authorization') auth: string | undefined,
    @Body()
    body: {
      guestEmail?: string;
      guestName?: string;
      shippingPhone?: string;
      shippingAddress?: string;
      provinceId?: number;
      wardId?: number;
      paymentMethod?: PaymentMethod;
      discountCode?: string;
      returnUrl?: string;
      items?: Array<{ variantId?: string; quantity?: number }>;
    },
  ) {
    const [type, token] = auth?.split(' ') ?? [];
    return this.orders.createGuestOrder(store, body, ip, type === 'Bearer' ? token : undefined);
  }

  @Get(':orderId')
  findForGuest(
    @CurrentStore() store: { id: string },
    @Param('orderId') orderId: string,
    @Query('email') email?: string,
  ) {
    return this.orders.findForGuest(store.id, orderId, email);
  }

  @Post(':orderId/pay')
  retryPayment(
    @CurrentStore() store: { id: string; currency: string },
    @Param('orderId') orderId: string,
    @Ip() ip: string,
    @Body() body: { email?: string; returnUrl?: string },
  ) {
    return this.orders.retryPayment(store, orderId, body, ip);
  }

  @Patch(':orderId/status')
  @UseGuards(MerchantAuthGuard, StoreMemberGuard)
  updateStatus(
    @CurrentStore() store: { id: string },
    @Param('orderId') orderId: string,
    @Body() body: { status?: OrderStatus },
  ) {
    return this.orders.updateStatus(store.id, orderId, body.status as OrderStatus);
  }

  @Patch(':orderId/shipment')
  @UseGuards(MerchantAuthGuard, StoreMemberGuard)
  ship(
    @CurrentStore() store: { id: string },
    @Param('orderId') orderId: string,
    @Body() body: { carrier?: string; trackingCode?: string },
  ) {
    return this.orders.ship(store.id, orderId, body);
  }

  @Post(':orderId/ghn')
  @UseGuards(MerchantAuthGuard, StoreMemberGuard)
  shipWithGhn(@CurrentStore() store: { id: string }, @Param('orderId') orderId: string) {
    return this.orders.shipWithGhn(store.id, orderId);
  }

  @Post(':orderId/ghn/sync')
  @UseGuards(MerchantAuthGuard, StoreMemberGuard)
  syncShipment(@CurrentStore() store: { id: string }, @Param('orderId') orderId: string) {
    return this.orders.syncShipment(store.id, orderId);
  }

  @Post(':orderId/refund')
  @UseGuards(MerchantAuthGuard, StoreMemberGuard)
  refund(@CurrentStore() store: { id: string }, @CurrentUser() user: AuthUser, @Param('orderId') orderId: string, @Ip() ip: string) {
    return this.orders.refund(store.id, orderId, user.email, ip);
  }
}

@Controller('stores/:storeSlug/draft-orders')
@UseGuards(TenantGuard, MerchantAuthGuard, StoreMemberGuard)
export class DraftOrderController {
  constructor(private readonly orders: OrderService) {}

  @Get()
  findAll(@CurrentStore() store: { id: string }) {
    return this.orders.findDrafts(store.id);
  }

  @Get(':id')
  findOne(@CurrentStore() store: { id: string }, @Param('id') id: string) {
    return this.orders.findDraft(store.id, id);
  }

  @Post()
  create(@CurrentStore() store: { id: string }, @Body() body: DraftInput) {
    return this.orders.createDraft(store.id, body);
  }

  @Put(':id')
  update(@CurrentStore() store: { id: string }, @Param('id') id: string, @Body() body: DraftInput) {
    return this.orders.updateDraft(store.id, id, body);
  }

  @Delete(':id')
  remove(@CurrentStore() store: { id: string }, @Param('id') id: string) {
    return this.orders.deleteDraft(store.id, id);
  }

  @Post(':id/complete')
  complete(
    @CurrentStore() store: { id: string },
    @Param('id') id: string,
    @Body() body: { markPaid?: boolean },
  ) {
    return this.orders.completeDraft(store.id, id, Boolean(body?.markPaid));
  }
}

// GHN order status callback (registered in the GHN developer portal, Webhook configuration).
@Controller('shipping/ghn')
export class GhnWebhookController {
  constructor(private readonly orders: OrderService) {}

  @Post('webhook')
  @HttpCode(200)
  callback(@Body() body: { OrderCode?: string; ClientOrderCode?: string }) {
    return this.orders.ghnCallback(body);
  }
}
