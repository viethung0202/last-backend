import { Body, Controller, Delete, Get, Post, Put, Query, UseGuards } from '@nestjs/common';
import { MerchantAuthGuard } from '../auth/merchant-auth.guard';
import { StoreMemberGuard } from '../auth/store-member.guard';
import { StoreOwnerGuard } from '../auth/store-owner.guard';
import { CurrentStore } from '../store/current-store.decorator';
import { TenantGuard } from '../store/tenant.guard';
import { ShippingService } from './shipping.service';
import type { ShippingInput } from './shipping.service';

type StoreRef = { id: string };

@Controller('stores/:storeSlug/shipping')
@UseGuards(TenantGuard)
export class ShippingController {
  constructor(private readonly shipping: ShippingService) {}

  // --- storefront checkout (public) ---

  @Get()
  options(@CurrentStore() store: StoreRef) {
    return this.shipping.options(store.id);
  }

  @Get('provinces')
  provinces(@CurrentStore() store: StoreRef) {
    return this.shipping.provinces(store.id);
  }

  @Get('wards')
  wards(@CurrentStore() store: StoreRef, @Query('provinceId') provinceId: string) {
    return this.shipping.wards(store.id, Number(provinceId));
  }

  // ponytail: public and calls GHN; add a per-IP rate limit if it gets abused
  @Post('quote')
  quote(@CurrentStore() store: StoreRef, @Body() body: ShippingInput & { items?: Array<{ variantId?: string; quantity?: number }> }) {
    return this.shipping.quote(store.id, body);
  }

  // --- merchant settings ---

  @Get('ghn')
  @UseGuards(MerchantAuthGuard, StoreMemberGuard)
  status(@CurrentStore() store: StoreRef) {
    return this.shipping.status(store.id);
  }

  @Put('ghn')
  @UseGuards(MerchantAuthGuard, StoreOwnerGuard)
  connect(@CurrentStore() store: StoreRef, @Body() body: { token?: string; shopId?: number | string }) {
    return this.shipping.connect(store.id, body);
  }

  @Delete('ghn')
  @UseGuards(MerchantAuthGuard, StoreOwnerGuard)
  disconnect(@CurrentStore() store: StoreRef) {
    return this.shipping.disconnect(store.id);
  }
}
