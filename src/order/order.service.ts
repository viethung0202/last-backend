import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Discount, OrderStatus, PaymentMethod, PaymentStatus, Prisma, ProductStatus } from '@prisma/client';
import { DiscountService } from '../discount/discount.service';
import { PaymentService } from '../payment/payment.service';
import { PrismaService } from '../prisma/prisma.service';
import { ShippingService } from '../shipping/shipping.service';
import { TokenService } from '../auth/token.service';

// GHN parcel statuses with nothing left to cancel
const GHN_CLOSED = ['cancel', 'delivered', 'returned', 'lost', 'damage'];

type CreateOrderInput = {
  guestEmail?: string;
  guestName?: string;
  shippingPhone?: string;
  shippingAddress?: string;
  // GHN stores: ids from GET /stores/:slug/shipping/provinces and /wards
  provinceId?: number;
  wardId?: number;
  paymentMethod?: PaymentMethod;
  discountCode?: string;
  // VNPAY only: storefront page VNPAY redirects back to
  returnUrl?: string;
  items?: Array<{
    variantId?: string;
    quantity?: number;
  }>;
};

export type DraftInput = {
  guestEmail?: string;
  guestName?: string;
  note?: string;
  discountCode?: string;
  items?: Array<{ variantId?: string; quantity?: number }>;
};

type Priced = {
  orderItems: Array<{
    variantId: string;
    productNameSnapshot: string;
    variantLabelSnapshot: string;
    unitPrice: Prisma.Decimal;
    quantity: number;
  }>;
  subtotal: Prisma.Decimal;
  discount: Discount | null;
  discountAmount: Prisma.Decimal;
  shippingFee: Prisma.Decimal;
  total: Prisma.Decimal;
  // grams, for the carrier quote
  weight: number;
};

@Injectable()
export class OrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentService,
    private readonly discounts: DiscountService,
    private readonly shipping: ShippingService,
    private readonly tokens: TokenService,
  ) {}

  findAllForStore(storeId: string) {
    return this.prisma.order.findMany({
      where: { storeId, status: { not: OrderStatus.DRAFT } },
      orderBy: { createdAt: 'desc' },
      include: { items: true, payments: true },
    });
  }

  // Public order tracking: guest proves ownership with the email used at checkout.
  async findForGuest(storeId: string, orderId: string, email: string | undefined) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, storeId, status: { not: OrderStatus.DRAFT }, guestEmail: email?.trim().toLowerCase() || '-' },
      include: { items: true, payments: { orderBy: { createdAt: 'asc' } } },
    });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    return order;
  }

  async createGuestOrder(
    store: { id: string; currency: string; b2bMinOrder?: Prisma.Decimal },
    input: CreateOrderInput,
    ipAddr: string,
    customerToken?: string,
  ) {
    const storeId = store.id;
    // signed-in shopper: the order goes to their account, and B2B customers get their price
    const account = customerToken ? await this.accountFor(storeId, customerToken) : null;
    const guestEmail = account ? account.email : this.requiredEmail(input.guestEmail);
    const guestName = this.requiredText(input.guestName, 'guestName');
    const shippingPhone = this.requiredPhone(input.shippingPhone);
    const paymentMethod = input.paymentMethod ?? PaymentMethod.COD;
    if (!Object.values(PaymentMethod).includes(paymentMethod)) {
      throw new BadRequestException('paymentMethod must be COD or VNPAY');
    }
    await this.payments.assertEnabled(store, paymentMethod);
    const items = input.items ?? [];
    if (items.length === 0) {
      throw new BadRequestException('items are required');
    }

    const b2b = account?.b2bDiscount ? account.b2bDiscount : null;
    const priced = await this.price(this.prisma, storeId, items, input.discountCode, true, b2b);
    if (b2b && store.b2bMinOrder && priced.subtotal.lessThan(store.b2bMinOrder)) {
      throw new BadRequestException(`Wholesale orders need a subtotal of at least ${store.b2bMinOrder.toString()} ${store.currency}`);
    }
    // GHN quote by address (store connected to GHN) or the store's flat fee; quoted before the transaction
    const shipping = await this.shipping.forOrder(storeId, { ...input, guestName, shippingPhone }, {
      weight: priced.weight,
      name: priced.orderItems.map((i) => i.productNameSnapshot).join(', ').slice(0, 512),
      value: priced.subtotal.toNumber(),
    });
    priced.shippingFee = new Prisma.Decimal(shipping.shippingFee);
    priced.total = priced.total.plus(priced.shippingFee);

    // stock is reserved at order time; unpaid VNPAY orders are cancelled by OrderExpiryService
    const order = await this.prisma.$transaction(async (tx) => {
      await this.reserve(tx, priced);

      // one Customer per store + email; guest name/email stay on the order as a snapshot
      const customer = await tx.customer.upsert({
        where: { storeId_email: { storeId, email: guestEmail } },
        update: {},
        create: { storeId, email: guestEmail, name: guestName },
      });

      return tx.order.create({
        data: {
          storeId,
          customerId: customer.id,
          guestEmail,
          guestName,
          shippingPhone,
          ...shipping,
          ...this.orderTotals(priced),
          items: { create: priced.orderItems },
          payments: { create: { method: paymentMethod, amount: priced.total } },
        },
        include: { items: true, payments: true },
      });
    });

    const paymentUrl =
      paymentMethod === PaymentMethod.VNPAY
        ? await this.payments.vnpayUrl(storeId, order.payments[0], input.returnUrl, ipAddr)
        : null;
    return { ...order, paymentUrl };
  }

  // Cancelling gives back what the order reserved: stock and the discount use. The status guard
  // makes it apply once, so a merchant cancel and the expiry sweep can't both restock.
  private async cancelOrder(tx: Prisma.TransactionClient, order: { id: string; storeId: string; discountCode: string | null }) {
    const { count } = await tx.order.updateMany({
      where: { id: order.id, status: { notIn: [OrderStatus.CANCELLED, OrderStatus.DRAFT] } },
      data: { status: OrderStatus.CANCELLED },
    });
    if (!count) return false;
    const items = await tx.orderItem.findMany({ where: { orderId: order.id, variantId: { not: null } } });
    for (const item of items) {
      await tx.productVariant.update({ where: { id: item.variantId! }, data: { stock: { increment: item.quantity } } });
    }
    if (order.discountCode) {
      await tx.discount.updateMany({
        where: { storeId: order.storeId, code: order.discountCode, usedCount: { gt: 0 } },
        data: { usedCount: { decrement: 1 } },
      });
    }
    await tx.payment.updateMany({ where: { orderId: order.id, status: PaymentStatus.PENDING }, data: { status: PaymentStatus.FAILED } });
    return true;
  }

  // Unpaid VNPAY orders: the payment link lives 15 minutes, so after `minutes` nobody can still pay.
  async expireUnpaid(minutes: number) {
    const orders = await this.prisma.order.findMany({
      where: {
        status: OrderStatus.PENDING,
        createdAt: { lt: new Date(Date.now() - minutes * 60_000) },
        payments: { some: { method: PaymentMethod.VNPAY }, none: { status: PaymentStatus.SUCCEEDED } },
      },
      select: { id: true, storeId: true, discountCode: true },
      take: 100,
    });
    let cancelled = 0;
    for (const order of orders) {
      if (await this.prisma.$transaction((tx) => this.cancelOrder(tx, order))) cancelled++;
    }
    return cancelled;
  }

  // Customer pays again after a failed/abandoned VNPAY attempt. Each attempt is its own Payment
  // (its id is the VNPAY txnRef), and whichever one the IPN confirms marks the order PAID.
  async retryPayment(store: { id: string; currency: string }, orderId: string, input: { email?: string; returnUrl?: string }, ipAddr: string) {
    await this.payments.assertEnabled(store, PaymentMethod.VNPAY);
    const order = await this.findForGuest(store.id, orderId, input.email);
    if (order.status !== OrderStatus.PENDING || !order.payments.some((p) => p.method === PaymentMethod.VNPAY)) {
      throw new BadRequestException('This order cannot be paid online');
    }
    if (order.payments.some((p) => p.status === PaymentStatus.SUCCEEDED)) {
      throw new BadRequestException('Order is already paid');
    }
    const payment = await this.prisma.payment.create({ data: { orderId, method: PaymentMethod.VNPAY, amount: order.total } });
    return { paymentUrl: await this.payments.vnpayUrl(store.id, payment, input.returnUrl, ipAddr) };
  }

  async updateStatus(storeId: string, orderId: string, status: OrderStatus) {
    if (!Object.values(OrderStatus).includes(status) || status === OrderStatus.DRAFT) {
      throw new BadRequestException('Invalid order status');
    }

    const order = await this.prisma.order.findFirst({
      where: { id: orderId, storeId, status: { not: OrderStatus.DRAFT } },
      select: {
        id: true, storeId: true, status: true, discountCode: true, carrier: true, trackingCode: true,
        payments: { where: { method: PaymentMethod.VNPAY, status: PaymentStatus.SUCCEEDED }, select: { id: true } },
      },
    });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    if (order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException('A cancelled order cannot be changed');
    }
    if (status === OrderStatus.CANCELLED && order.payments.length) {
      throw new BadRequestException('This order was paid online. Refund it instead of cancelling');
    }
    if (status === OrderStatus.CANCELLED) {
      await this.cancelGhnParcel(storeId, order);
    }

    return this.prisma.$transaction(async (tx) => {
      if (status === OrderStatus.CANCELLED) {
        await this.cancelOrder(tx, order);
        return tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true, payments: true } });
      }
      // COD is collected on delivery
      if (status === OrderStatus.DELIVERED) {
        await tx.payment.updateMany({
          where: { orderId, method: PaymentMethod.COD, status: PaymentStatus.PENDING },
          data: { status: PaymentStatus.SUCCEEDED, paidAt: new Date() },
        });
      }
      return tx.order.update({
        where: { id: orderId },
        data: { status },
        include: { items: true, payments: true },
      });
    });
  }

  // Merchant hands the parcel to a carrier: records who carries it and the tracking code, and marks it
  // SHIPPED. Only orders that may leave the shop: paid, or COD (collected on delivery). Can be re-saved to fix a typo.
  async ship(storeId: string, orderId: string, input: { carrier?: string; trackingCode?: string }) {
    const carrier = this.requiredText(input.carrier, 'carrier');
    const trackingCode = this.requiredText(input.trackingCode, 'trackingCode');
    await this.shippableOrder(storeId, orderId);
    return this.prisma.order.update({
      where: { id: orderId },
      data: { carrier, trackingCode, shippingStatus: null, status: OrderStatus.SHIPPED },
      include: { items: true, payments: true },
    });
  }

  // Books the parcel with the store's GHN account (instead of typing a tracking code).
  async shipWithGhn(storeId: string, orderId: string) {
    const order = await this.shippableOrder(storeId, orderId);
    if (order.carrier === 'GHN' && order.trackingCode) {
      return this.syncShipment(storeId, orderId);
    }
    const variantIds = order.items.flatMap((i) => (i.variantId ? [i.variantId] : []));
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: variantIds } },
      select: { id: true, product: { select: { weight: true } } },
    });
    const codUnpaid = order.payments.some((p) => p.method === PaymentMethod.COD && p.status === PaymentStatus.PENDING);
    const { trackingCode } = await this.shipping.createShipment(storeId, {
      ...order,
      codAmount: codUnpaid ? Math.round(Number(order.total)) : 0,
      items: order.items.map((i) => ({
        name: i.productNameSnapshot + (i.variantLabelSnapshot !== 'Default' ? ` (${i.variantLabelSnapshot})` : ''),
        quantity: i.quantity,
        price: Math.round(Number(i.unitPrice)),
        weight: variants.find((v) => v.id === i.variantId)?.product.weight ?? 500,
      })),
    });
    await this.prisma.order.update({
      where: { id: orderId },
      data: { carrier: 'GHN', trackingCode, status: OrderStatus.SHIPPED },
    });
    return this.syncShipment(storeId, orderId);
  }

  // Reads the parcel status from GHN (never from the caller) and records it. Delivered by GHN = DELIVERED,
  // which also marks the COD payment collected.
  async syncShipment(storeId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({ where: { id: orderId, storeId }, select: { status: true, carrier: true, trackingCode: true } });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    if (order.carrier !== 'GHN' || !order.trackingCode) {
      throw new BadRequestException('This order has no GHN shipment');
    }
    const shippingStatus = await this.shipping.shipmentStatus(storeId, order.trackingCode);
    await this.prisma.order.update({ where: { id: orderId }, data: { shippingStatus } });
    if (shippingStatus === 'delivered' && order.status === OrderStatus.SHIPPED) {
      return this.updateStatus(storeId, orderId, OrderStatus.DELIVERED);
    }
    return this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true, payments: true } });
  }

  // A cancelled order takes its GHN parcel with it. Runs before anything else changes, so when GHN refuses
  // (already picked up) the order stays as it is. The live status is read first: a parcel delivered,
  // returned or cancelled on GHN's side has nothing left to cancel.
  private async cancelGhnParcel(storeId: string, order: { id: string; carrier: string | null; trackingCode: string | null }) {
    if (order.carrier !== 'GHN' || !order.trackingCode) return;
    let shippingStatus = await this.shipping.shipmentStatus(storeId, order.trackingCode);
    if (!GHN_CLOSED.includes(shippingStatus)) {
      await this.shipping.cancelShipment(storeId, order.trackingCode);
      shippingStatus = 'cancel';
    }
    await this.prisma.order.update({ where: { id: order.id }, data: { shippingStatus } });
  }

  // GHN callback. It carries no signature, so it is only a hint: the order is found by our id + GHN code
  // and its status is read back from GHN with the store's own token.
  async ghnCallback(body: { OrderCode?: string; ClientOrderCode?: string }) {
    const order = body.OrderCode && body.ClientOrderCode
      ? await this.prisma.order.findFirst({
          where: { id: body.ClientOrderCode, trackingCode: body.OrderCode, carrier: 'GHN' },
          select: { id: true, storeId: true },
        })
      : null;
    if (!order) {
      return { ok: false }; // 2xx so GHN does not retry an order we don't know
    }
    const synced = await this.syncShipment(order.storeId, order.id);
    return { ok: true, status: synced.status, shippingStatus: synced.shippingStatus };
  }

  // Orders that may leave the shop: paid, or COD (collected on delivery).
  private async shippableOrder(storeId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, storeId, status: { not: OrderStatus.DRAFT } },
      include: { items: true, payments: true },
    });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    const cod = order.payments.some((p) => p.method === PaymentMethod.COD);
    const shippable = order.status === OrderStatus.PAID || order.status === OrderStatus.SHIPPED || (cod && order.status === OrderStatus.PENDING);
    if (!shippable) {
      throw new BadRequestException(`An order that is ${order.status}${cod ? '' : ' and not paid'} cannot be shipped`);
    }
    return order;
  }

  // Money back first, then the order is cancelled (stock + discount returned). If VNPAY fails nothing changes.
  // ponytail: no lock between the VNPAY call and our write; a double click is the same VNPAY request id
  // (payment id), so VNPAY refuses the second. Add a REFUNDING status if admins ever refund concurrently.
  async refund(storeId: string, orderId: string, createBy: string, ipAddr: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, storeId },
      select: { id: true, storeId: true, status: true, discountCode: true, carrier: true, trackingCode: true, payments: true },
    });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    const payment = order.payments.find((p) => p.method === PaymentMethod.VNPAY && p.status === PaymentStatus.SUCCEEDED);
    if (!payment) {
      throw new BadRequestException('There is no paid VNPAY payment to refund');
    }
    if (order.status !== OrderStatus.PAID && order.status !== OrderStatus.SHIPPED) {
      throw new BadRequestException('Only paid or shipped orders can be refunded');
    }
    // parcel first: if GHN already has it, no money goes back while it is still on its way
    await this.cancelGhnParcel(storeId, order);
    await this.payments.refundVnpay(payment, createBy, ipAddr);
    return this.prisma.$transaction(async (tx) => {
      await tx.payment.updateMany({
        where: { id: payment.id, status: PaymentStatus.SUCCEEDED },
        data: { status: PaymentStatus.REFUNDED, refundedAt: new Date() },
      });
      await this.cancelOrder(tx, order);
      return tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true, payments: true } });
    });
  }

  // ---- draft orders (merchant-created, no stock reserved until completed) ----

  findDrafts(storeId: string) {
    return this.prisma.order.findMany({
      where: { storeId, status: OrderStatus.DRAFT },
      orderBy: { createdAt: 'desc' },
      include: { items: true },
    });
  }

  async findDraft(storeId: string, id: string) {
    const draft = await this.prisma.order.findFirst({
      where: { id, storeId, status: OrderStatus.DRAFT },
      include: { items: true },
    });
    if (!draft) {
      throw new NotFoundException('Draft order not found');
    }
    return draft;
  }

  async createDraft(storeId: string, input: DraftInput) {
    const priced = await this.price(this.prisma, storeId, input.items ?? [], input.discountCode, false);
    return this.prisma.order.create({
      data: { storeId, status: OrderStatus.DRAFT, ...this.draftFields(input), ...this.orderTotals(priced), items: { create: priced.orderItems } },
      include: { items: true },
    });
  }

  async updateDraft(storeId: string, id: string, input: DraftInput) {
    await this.findDraft(storeId, id);
    const priced = await this.price(this.prisma, storeId, input.items ?? [], input.discountCode, false);
    return this.prisma.$transaction(async (tx) => {
      await tx.orderItem.deleteMany({ where: { orderId: id } });
      return tx.order.update({
        where: { id },
        data: { ...this.draftFields(input), ...this.orderTotals(priced), items: { create: priced.orderItems } },
        include: { items: true },
      });
    });
  }

  async deleteDraft(storeId: string, id: string) {
    await this.findDraft(storeId, id);
    await this.prisma.$transaction([
      this.prisma.orderItem.deleteMany({ where: { orderId: id } }),
      this.prisma.order.delete({ where: { id } }),
    ]);
    return { deleted: true };
  }

  // Turns a draft into a real order: re-prices at today's prices, reserves stock,
  // creates the customer. ponytail: manual payment only (cash/bank transfer, COD record);
  // a VNPAY payment link for drafts can reuse PaymentService.vnpayUrl later.
  async completeDraft(storeId: string, id: string, markPaid: boolean) {
    const draft = await this.findDraft(storeId, id);
    const guestEmail = this.requiredEmail(draft.guestEmail ?? undefined);
    const guestName = this.requiredText(draft.guestName ?? undefined, 'guestName');
    const priced = await this.price(
      this.prisma,
      storeId,
      draft.items.flatMap((i) => (i.variantId ? [{ variantId: i.variantId, quantity: i.quantity }] : [])),
      draft.discountCode ?? undefined,
      false,
    );
    if (priced.orderItems.length !== draft.items.length) {
      throw new BadRequestException('A product in this draft no longer exists');
    }

    return this.prisma.$transaction(async (tx) => {
      await this.reserve(tx, priced);
      const customer = await tx.customer.upsert({
        where: { storeId_email: { storeId, email: guestEmail } },
        update: {},
        create: { storeId, email: guestEmail, name: guestName },
      });
      await tx.orderItem.deleteMany({ where: { orderId: id } });
      return tx.order.update({
        where: { id },
        data: {
          customerId: customer.id,
          status: markPaid ? OrderStatus.PAID : OrderStatus.PENDING,
          ...this.orderTotals(priced),
          items: { create: priced.orderItems },
          payments: {
            create: {
              method: PaymentMethod.COD,
              amount: priced.total,
              ...(markPaid ? { status: PaymentStatus.SUCCEEDED, paidAt: new Date() } : {}),
            },
          },
        },
        include: { items: true, payments: true },
      });
    });
  }

  // ---- pricing -------------------------------------------------------------

  private draftFields(input: DraftInput) {
    return {
      guestEmail: input.guestEmail?.trim().toLowerCase() || null,
      guestName: input.guestName?.trim() || null,
      note: input.note?.trim() || null,
    };
  }

  private orderTotals(p: Priced) {
    return {
      subtotal: p.subtotal,
      discountCode: p.discount?.code ?? null,
      discountAmount: p.discountAmount,
      shippingFee: p.shippingFee,
      total: p.total,
    };
  }

  private async accountFor(storeId: string, token: string) {
    let id: string;
    let pv: string | undefined;
    try {
      ({ id, pv } = this.tokens.verify(token, 'customer'));
    } catch {
      throw new UnauthorizedException('Your session expired. Sign in again.');
    }
    const customer = await this.prisma.customer.findFirst({
      where: { id, storeId, passwordSetAt: { not: null } },
      select: { email: true, b2bDiscount: true, passwordHash: true },
    });
    if (!customer || !this.tokens.isCurrent(pv, customer.passwordHash)) throw new UnauthorizedException('Your session expired. Sign in again.');
    return { email: customer.email, b2bDiscount: customer.b2bDiscount };
  }

  // Prices cart lines from the DB (never trusts the client) and applies the discount code.
  private async price(
    db: PrismaService,
    storeId: string,
    items: Array<{ variantId?: string; quantity?: number }>,
    discountCode: string | undefined,
    activeOnly: boolean,
    b2bDiscount: Prisma.Decimal | null = null,
  ): Promise<Priced> {
    // B2B: percent off every unit price, rounded to the currency's 2 decimals
    const factor = b2bDiscount ? new Prisma.Decimal(1).minus(b2bDiscount.dividedBy(100)) : null;
    if (items.length === 0) {
      throw new BadRequestException('items are required');
    }
    const quantities = new Map<string, number>();
    for (const item of items) {
      const variantId = this.requiredText(item.variantId, 'variantId');
      const quantity = this.requiredCount(item.quantity, 'quantity');
      quantities.set(variantId, (quantities.get(variantId) ?? 0) + quantity);
    }

    const variants = await db.productVariant.findMany({
      where: {
        id: { in: [...quantities.keys()] },
        product: { storeId, ...(activeOnly ? { status: ProductStatus.ACTIVE } : {}) },
      },
      include: { product: true },
    });
    if (variants.length !== quantities.size) {
      throw new BadRequestException('Some variants are not available');
    }

    let subtotal = new Prisma.Decimal(0);
    let weight = 0;
    const orderItems = variants.map((variant) => {
      const quantity = quantities.get(variant.id) ?? 0;
      if (variant.stock < quantity) {
        throw new BadRequestException(`${variant.product.name} is out of stock`);
      }
      const unitPrice = factor ? variant.price.times(factor).toDecimalPlaces(2) : variant.price;
      subtotal = subtotal.plus(unitPrice.times(quantity));
      weight += variant.product.weight * quantity;
      return {
        variantId: variant.id,
        productNameSnapshot: variant.product.name,
        variantLabelSnapshot: this.variantLabel(variant.optionValues),
        unitPrice,
        quantity,
      };
    });

    let discount: Discount | null = null;
    let discountAmount = new Prisma.Decimal(0);
    if (discountCode?.trim()) {
      ({ discount, amount: discountAmount } = await this.discounts.quote(db, storeId, discountCode, subtotal));
    }
    const shippingFee = new Prisma.Decimal(0);
    return { orderItems, subtotal, discount, discountAmount, shippingFee, weight, total: subtotal.minus(discountAmount) };
  }

  // Stock decrement only matches while enough is left, so two checkouts can't oversell.
  private async reserve(tx: Prisma.TransactionClient, priced: Priced) {
    for (const item of priced.orderItems) {
      const { count } = await tx.productVariant.updateMany({
        where: { id: item.variantId, stock: { gte: item.quantity } },
        data: { stock: { decrement: item.quantity } },
      });
      if (count === 0) {
        throw new BadRequestException(`${item.productNameSnapshot} is out of stock`);
      }
    }
    if (priced.discount) {
      await this.discounts.consume(tx, priced.discount);
    }
  }

  private requiredText(value: string | undefined, field: string) {
    const text = value?.trim();
    if (!text) {
      throw new BadRequestException(`${field} is required`);
    }
    return text;
  }

  private requiredEmail(value: string | undefined) {
    const email = this.requiredText(value, 'guestEmail').toLowerCase();
    if (!email.includes('@')) {
      throw new BadRequestException('Valid guestEmail is required');
    }
    return email;
  }

  private requiredPhone(value: string | undefined) {
    const phone = this.requiredText(value, 'shippingPhone').replace(/[\s.-]/g, '');
    if (!/^\+?\d{9,12}$/.test(phone)) {
      throw new BadRequestException('shippingPhone must be a phone number');
    }
    return phone;
  }

  private requiredCount(value: number | undefined, field: string) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
      throw new BadRequestException(`${field} must be a positive integer`);
    }
    return value;
  }

  private variantLabel(optionValues: unknown) {
    if (!optionValues || Object.keys(optionValues).length === 0) {
      return 'Default';
    }
    return Object.entries(optionValues as Record<string, string>)
      .map(([key, value]) => `${key}: ${value}`)
      .join(', ');
  }
}
