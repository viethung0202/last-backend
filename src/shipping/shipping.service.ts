import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ProductStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Ghn = { token: string; shopId: number };
type Place = { id: number; name: string };
export type ShippingInput = { shippingAddress?: string; provinceId?: number; wardId?: number; guestName?: string; shippingPhone?: string };
type Parcel = {
  name: string | null; phone: string; address: string; ward: string; province: string; codAmount: number;
  items: Array<{ name: string; quantity: number; price: number; weight: number }>;
};

const DAY = 24 * 3600_000;

// GHN (Giao Hang Nhanh) on the 2-level address model (province + ward, since 2025-07-01).
// Each store connects its own GHN account; without one the store's flat fee applies.
@Injectable()
export class ShippingService {
  // province/ward lists are the same for every GHN account: cache per path for a day
  private readonly cache = new Map<string, { at: number; data: Place[] }>();

  constructor(private readonly prisma: PrismaService) {}

  // What the checkout needs to know (no secrets).
  async options(storeId: string) {
    const store = await this.prisma.store.findUniqueOrThrow({ where: { id: storeId }, select: { shippingFee: true, ghn: { select: { shopId: true } } } });
    return { provider: store.ghn ? 'GHN' : 'FLAT', flatFee: store.shippingFee };
  }

  async provinces(storeId: string) {
    return this.places(await this.requireGhn(storeId), '/v3/master-data/province/all');
  }

  async wards(storeId: string, provinceId: number) {
    return this.wardsOf(await this.requireGhn(storeId), provinceId);
  }

  // Checkout preview. The order is re-quoted on the server when placed.
  async quote(storeId: string, input: ShippingInput & { items?: Array<{ variantId?: string; quantity?: number }> }) {
    const ghn = await this.requireGhn(storeId);
    const ids = (input.items ?? []).map((i) => String(i.variantId));
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: ids }, product: { storeId, status: ProductStatus.ACTIVE } },
      select: { id: true, product: { select: { weight: true } } },
    });
    const weight = (input.items ?? []).reduce((sum, i) => {
      const v = variants.find((x) => x.id === i.variantId);
      return sum + (v ? v.product.weight * Math.max(1, Math.floor(Number(i.quantity) || 1)) : 0);
    }, 0);
    const { fee } = await this.ghnFee(ghn, input, weight || 500);
    return { fee };
  }

  // Shipping fields for a new storefront order: GHN quote by address, or the flat fee.
  // `cart` is only used to ask GHN whether it would accept the parcel (see below).
  async forOrder(storeId: string, input: ShippingInput, cart: { weight: number; name: string; value: number }) {
    const { weight } = cart;
    const store = await this.prisma.store.findUniqueOrThrow({ where: { id: storeId }, select: { shippingFee: true, ghn: true } });
    const street = input.shippingAddress?.trim();
    if (!street) {
      throw new BadRequestException('shippingAddress is required');
    }
    if (!store.ghn) {
      return { shippingFee: store.shippingFee, shippingAddress: street };
    }
    const { fee, province, ward } = await this.ghnFee(store.ghn, input, weight);
    const address = `${street}, ${ward.name}, ${province.name}`;
    // The fee API accepts any street, but booking checks that the street lies in the ward ("To address
    // conflict"). Ask now (preview books nothing) so the shopper fixes it, not the merchant after payment.
    try {
      await this.call(store.ghn, '/v2/shipping-order/preview', this.parcel({
        name: input.guestName ?? null, phone: input.shippingPhone ?? '', address, ward: ward.name, province: province.name, codAmount: 0,
        items: [{ name: cart.name, quantity: 1, price: Math.round(cart.value), weight }],
      }));
    } catch (e) {
      if (e instanceof BadRequestException && /address conflict/i.test(e.message)) {
        throw new BadRequestException(`GHN cannot find "${street}" in ${ward.name}. Check the house number and street.`);
      }
      throw e;
    }
    return {
      shippingFee: fee,
      shippingAddress: address,
      shippingProvince: province.name,
      shippingWard: ward.name,
      shippingWardId: ward.id,
    };
  }

  // --- merchant: connect / disconnect the store's GHN account ---

  async status(storeId: string) {
    const ghn = await this.prisma.storeGhn.findUnique({ where: { storeId }, select: { shopId: true } });
    return { connected: !!ghn, shopId: ghn?.shopId ?? null };
  }

  // Checks the token against GHN and that the shop belongs to it before saving.
  async connect(storeId: string, input: { token?: string; shopId?: number | string }) {
    const token = input.token?.trim();
    const shopId = Number(input.shopId);
    if (!token || !Number.isInteger(shopId) || shopId <= 0) {
      throw new BadRequestException('token and shopId are required');
    }
    const data = await this.call<{ shops: Array<{ _id: number; name: string }> }>({ token, shopId }, '/v2/shop/all', { offset: 0, limit: 200 });
    const shop = data.shops?.find((s) => s._id === shopId);
    if (!shop) {
      throw new BadRequestException(`GHN shop ${shopId} does not belong to this token`);
    }
    await this.prisma.storeGhn.upsert({ where: { storeId }, create: { storeId, token, shopId }, update: { token, shopId } });
    return { connected: true, shopId, shopName: shop.name };
  }

  async disconnect(storeId: string) {
    await this.prisma.storeGhn.deleteMany({ where: { storeId } });
    return { connected: false, shopId: null };
  }

  // --- shipments ---

  // Books the parcel with GHN. client_order_code = our order id, so a repeated call returns the same
  // GHN order instead of a second one. The customer already paid the shipping fee to the shop, so the
  // shop pays GHN (payment_type_id 1); for COD, GHN collects `codAmount` from the customer.
  async createShipment(
    storeId: string,
    order: {
      id: string; guestName: string | null; shippingPhone: string | null; shippingAddress: string | null;
      shippingWard: string | null; shippingProvince: string | null; codAmount: number;
      items: Parcel['items'];
    },
  ) {
    const ghn = await this.requireGhn(storeId);
    if (!order.shippingWard || !order.shippingProvince || !order.shippingPhone || !order.shippingAddress) {
      throw new BadRequestException('This order has no GHN address (it was placed before the store connected GHN)');
    }
    const data = await this.call<{ order_code: string; total_fee: number }>(ghn, '/v2/shipping-order/create', {
      client_order_code: order.id,
      ...this.parcel({
        name: order.guestName, phone: order.shippingPhone, address: order.shippingAddress,
        ward: order.shippingWard, province: order.shippingProvince, codAmount: order.codAmount, items: order.items,
      }),
    });
    return { trackingCode: data.order_code, fee: data.total_fee };
  }

  // Body shared by /preview and /create.
  private parcel(p: Parcel) {
    return {
      payment_type_id: 1,
      required_note: 'CHOXEMHANGKHONGTHU',
      to_name: p.name ?? 'Customer',
      to_phone: p.phone,
      to_address: p.address,
      to_ward_name: p.ward,
      to_province_name: p.province,
      is_new_to_address: true,
      cod_amount: p.codAmount,
      service_type_id: 2,
      weight: Math.max(1, p.items.reduce((sum, i) => sum + i.weight * i.quantity, 0)),
      content: p.items.map((i) => `${i.name} x${i.quantity}`).join(', ').slice(0, 2000),
      items: p.items.map((i) => ({ name: i.name.slice(0, 512), quantity: i.quantity, price: i.price, weight: i.weight })),
    };
  }

  // GHN cancels only before pickup; afterwards it answers result=false and the parcel must come back first.
  async cancelShipment(storeId: string, trackingCode: string) {
    const ghn = await this.requireGhn(storeId);
    const data = await this.call<Array<{ order_code: string; result: boolean; message?: string }> | null>(ghn, '/v2/switch-status/cancel', { order_codes: [trackingCode] });
    const r = data?.find((x) => x.order_code === trackingCode);
    if (!r?.result) {
      throw new BadRequestException(`GHN cannot cancel parcel ${trackingCode}${r?.message ? ` (${r.message})` : ''}. It is probably picked up already: have GHN return it, then try again.`);
    }
  }

  async shipmentStatus(storeId: string, trackingCode: string) {
    const ghn = await this.requireGhn(storeId);
    const data = await this.call<{ status: string }>(ghn, `/v2/shipping-order/detail?order_code=${encodeURIComponent(trackingCode)}`);
    return data.status;
  }

  // --- GHN calls ---

  private async ghnFee(ghn: Ghn, input: ShippingInput, weight: number) {
    const provinceId = Number(input.provinceId);
    const wardId = Number(input.wardId);
    const street = input.shippingAddress?.trim() || '';
    const province = (await this.places(ghn, '/v3/master-data/province/all')).find((p) => p.id === provinceId);
    if (!province) {
      throw new BadRequestException('Choose a province');
    }
    const ward = (await this.wardsOf(ghn, provinceId)).find((w) => w.id === wardId);
    if (!ward) {
      throw new BadRequestException('Choose a ward in that province');
    }
    // service 2 = light parcel (< 20 kg). ponytail: heavier carts need service 5 with per-item sizes
    const data = await this.call<{ total: number }>(ghn, '/v2/shipping-order/fee', {
      is_new_to_address: true,
      to_ward_id_v2: ward.id,
      to_address_v2: [street, ward.name, province.name].filter(Boolean).join(', '),
      service_type_id: 2,
      weight: Math.max(1, Math.round(weight)),
    });
    return { fee: data.total, province, ward };
  }

  private wardsOf(ghn: Ghn, provinceId: number) {
    if (!Number.isInteger(provinceId) || provinceId <= 0) {
      throw new BadRequestException('provinceId is required');
    }
    return this.places(ghn, `/v3/master-data/ward/all-by-province-id?province_id=${provinceId}&limit=200`);
  }

  private async places(ghn: Ghn, path: string): Promise<Place[]> {
    const hit = this.cache.get(path);
    if (hit && Date.now() - hit.at < DAY) {
      return hit.data;
    }
    const raw = await this.call<Array<{ _id: number; name: string; status: number }> | null>(ghn, path);
    const data = (raw ?? []).filter((p) => p.status === 1).map((p) => ({ id: p._id, name: p.name }));
    if (data.length) {
      this.cache.set(path, { at: Date.now(), data });
    }
    return data;
  }

  private async requireGhn(storeId: string): Promise<Ghn> {
    const ghn = await this.prisma.storeGhn.findUnique({ where: { storeId } });
    if (!ghn) {
      throw new NotFoundException('This store does not ship with GHN');
    }
    return ghn;
  }

  private async call<T>(ghn: Ghn, path: string, body?: unknown): Promise<T> {
    const base = process.env.GHN_API_URL ?? 'https://dev-online-gateway.ghn.vn/shiip/public-api';
    let res: Response;
    try {
      res = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', Token: ghn.token, ShopId: String(ghn.shopId) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ServiceUnavailableException('GHN is not reachable, try again');
    }
    const json = (await res.json().catch(() => null)) as { code?: number; message?: string; data?: T } | null;
    if (json?.code !== 200) {
      throw new BadRequestException(`GHN: ${json?.message ?? `HTTP ${res.status}`}`);
    }
    return json.data as T;
  }
}
