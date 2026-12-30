import fs from 'fs/promises';
import path from 'path';
import { INITIAL_DATABASE } from './seed';
import {
  computeServerOrderQuote,
  getRazorpayConfig,
  verifyRazorpayPaymentSignature,
} from './razorpay';
import { sanitizeText } from './security';
import {
  Coupon,
  Customer,
  DeliveryAddress,
  FulfillmentStatus,
  HelpdeskTicket,
  HelpdeskTicketStatus,
  KalaDatabase,
  Order,
  PaymentMode,
  PaymentStatus,
  PendingCheckout,
  Product,
  ReturnExchangeRequest,
  SizeCode,
  SizeVariant,
  StoreSettings,
} from './types';

const DATA_DIR = path.join(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'kala-db.json');

// One write queue per process, shared even if routes are bundled with separate copies of this file.
const writeQueue = globalThis as typeof globalThis & { kalaDbWriteChain?: Promise<unknown> };

async function ensureDbFile(): Promise<void> {
  try {
    await fs.access(DB_PATH);
  } catch {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(DB_PATH, JSON.stringify(INITIAL_DATABASE, null, 2), 'utf8');
  }
}

export async function getDb(): Promise<KalaDatabase> {
  await ensureDbFile();
  const raw = await fs.readFile(DB_PATH, 'utf8');
  return JSON.parse(raw) as KalaDatabase;
}

export function mutateDb<T>(mutator: (db: KalaDatabase) => T | Promise<T>): Promise<T> {
  const next = (writeQueue.kalaDbWriteChain ?? Promise.resolve()).then(async () => {
    const db = await getDb();
    const result = await mutator(db);
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tmpPath = `${DB_PATH}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(db, null, 2), 'utf8');
    await fs.rename(tmpPath, DB_PATH);
    return result;
  });
  writeQueue.kalaDbWriteChain = next.catch(() => undefined);
  return next;
}

export async function updateSettings(nextSettings: StoreSettings): Promise<StoreSettings> {
  return mutateDb((db) => {
    db.settings = nextSettings;
    return db.settings;
  });
}

export async function upsertProduct(product: Product): Promise<Product> {
  return mutateDb((db) => {
    const idx = db.products.findIndex((p) => p.id === product.id);
    if (idx >= 0) {
      db.products[idx] = product;
    } else {
      db.products.unshift(product);
    }
    return product;
  });
}

export async function deleteProduct(productId: string): Promise<boolean> {
  return mutateDb((db) => {
    const prevLen = db.products.length;
    db.products = db.products.filter((p) => p.id !== productId);
    return db.products.length < prevLen;
  });
}

export async function updateProductSizes(
  productId: string,
  sizes: SizeVariant[]
): Promise<Product | null> {
  return mutateDb((db) => {
    const product = db.products.find((p) => p.id === productId);
    if (!product) return null;
    product.sizes = sizes.map((s) => ({
      size: s.size,
      sku: sanitizeText(s.sku, 64),
      stock: Math.max(0, Math.min(100000, Math.floor(Number(s.stock) || 0))),
    }));
    return product;
  });
}

export interface RazorpayVerificationPayload {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

export interface CreateOrderInput {
  items: Array<{
    productId: string;
    size: SizeCode;
    quantity: number;
    colorName?: string;
  }>;
  address: DeliveryAddress;
  paymentMode: PaymentMode;
  customerNote?: string;
  couponCode?: string;
  razorpay?: RazorpayVerificationPayload;
}

export type CheckoutDraft = Omit<PendingCheckout, 'razorpayOrderId' | 'createdAt'>;

/** Prices and validates a checkout on the server without changing anything. */
export function buildCheckoutDraft(db: KalaDatabase, input: CreateOrderInput): CheckoutDraft {
  const quote = computeServerOrderQuote(db, input.items, input.paymentMode, input.couponCode);

  const items: Order['items'] = input.items.map((reqItem) => {
    const product = db.products.find((p) => p.id === reqItem.productId && p.active)!;
    const sizeEntry = product.sizes.find((s) => s.size === reqItem.size)!;
    const requestedColor = sanitizeText(reqItem.colorName, 60);
    const matchedSwatch = requestedColor
      ? product.colorSwatches.find(
          (sw) => sw.name.toLowerCase() === requestedColor.toLowerCase()
        )
      : undefined;
    const swatchThumb = matchedSwatch?.images?.find((img) => img.url)?.url;

    return {
      productId: product.id,
      productSlug: product.slug,
      title: product.title,
      colorName: matchedSwatch?.name || product.primaryColorName,
      colorHex: matchedSwatch?.hex || product.primaryColorHex,
      size: reqItem.size,
      sku: sizeEntry.sku,
      price: product.price,
      quantity: reqItem.quantity,
      thumbnail: swatchThumb || product.images[0]?.url || '',
    };
  });

  return {
    amountPaise: quote.amountPaise,
    paymentMode: input.paymentMode,
    items,
    address: {
      fullName: sanitizeText(input.address.fullName, 120),
      phone: sanitizeText(input.address.phone, 24),
      email: sanitizeText(input.address.email, 160),
      line1: sanitizeText(input.address.line1, 220),
      line2: sanitizeText(input.address.line2, 220) || undefined,
      city: sanitizeText(input.address.city, 80),
      state: sanitizeText(input.address.state, 80),
      pincode: sanitizeText(input.address.pincode, 10),
    },
    customerNote: sanitizeText(input.customerNote, 500) || undefined,
    subtotal: quote.subtotal,
    shippingFee: quote.shippingFee,
    codFee: quote.codFee,
    discountCode: quote.appliedCouponCode,
    discountAmount: quote.discountAmount,
    total: quote.total,
  };
}

/** Takes stock and writes the order, customer and coupon usage. Call inside mutateDb. */
function recordOrder(
  db: KalaDatabase,
  draft: CheckoutDraft,
  payment: {
    status: PaymentStatus;
    referenceId: string;
    razorpayOrderId?: string;
    note: string;
  }
): Order {
  const shortages: string[] = [];
  const items = draft.items.map((item) => {
    const product = db.products.find((p) => p.id === item.productId);
    const sizeEntry = product?.sizes.find((s) => s.size === item.size);
    // A paid order is always kept, even if the last piece sold while the customer was paying.
    const stockDeducted = Math.min(item.quantity, Math.max(0, sizeEntry?.stock ?? 0));
    if (sizeEntry) sizeEntry.stock -= stockDeducted;
    if (product) product.soldCount = (product.soldCount || 0) + item.quantity;
    if (stockDeducted < item.quantity) {
      shortages.push(`${item.title} (${item.size}) short by ${item.quantity - stockDeducted}`);
    }
    return { ...item, stockDeducted };
  });

  if (draft.discountCode) {
    const code = draft.discountCode.toUpperCase();
    const coupon = db.coupons.find((c) => c.code.toUpperCase() === code);
    if (coupon) coupon.usageCount += 1;
  }

  const { address } = draft;
  const now = new Date().toISOString();
  const emailLower = address.email.toLowerCase();
  let customer = db.customers.find(
    (c) => c.email.toLowerCase() === emailLower || c.phone === address.phone
  );

  if (customer) {
    customer.name = address.fullName;
    customer.phone = address.phone;
    customer.email = address.email;
    customer.city = address.city;
    customer.state = address.state;
    customer.pincode = address.pincode;
    customer.addressLine1 = address.line1;
    customer.totalOrders += 1;
    customer.totalSpent += draft.total;
    customer.lastOrderAt = now;
    customer.preferredSize = items[0]?.size || customer.preferredSize;
  } else {
    customer = {
      id: `cust-${Date.now()}`,
      name: address.fullName,
      email: address.email,
      phone: address.phone,
      city: address.city,
      state: address.state,
      pincode: address.pincode,
      addressLine1: address.line1,
      totalOrders: 1,
      totalSpent: draft.total,
      preferredSize: items[0]?.size,
      firstOrderAt: now,
      lastOrderAt: now,
    };
    db.customers.unshift(customer);
  }

  const order: Order = {
    id: `ord-${Date.now()}`,
    orderNumber: `KS-${new Date().getFullYear()}-${1001 + db.orders.length}`,
    createdAt: now,
    customerId: customer.id,
    items,
    address,
    customerNote: draft.customerNote,
    adminNote: shortages.length
      ? `PAID BUT OUT OF STOCK: ${shortages.join('; ')}. Restock or refund the customer.`
      : undefined,
    paymentMode: draft.paymentMode,
    paymentStatus: payment.status,
    paymentReferenceId: payment.referenceId,
    razorpayOrderId: payment.razorpayOrderId,
    fulfillmentStatus: 'Confirmed',
    subtotal: draft.subtotal,
    shippingFee: draft.shippingFee,
    codFee: draft.codFee,
    discountCode: draft.discountCode,
    discountAmount: draft.discountAmount,
    total: draft.total,
    tracking: {
      courierName: '',
      awbNumber: '',
      trackingUrl: '',
    },
    timeline: [{ status: 'Confirmed', timestamp: now, note: payment.note }],
  };

  db.orders.unshift(order);
  return order;
}

const PENDING_CHECKOUT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Must succeed before the payment window opens, so no payment can arrive without its order. */
export async function savePendingCheckout(pending: PendingCheckout): Promise<void> {
  await mutateDb((db) => {
    const cutoff = Date.now() - PENDING_CHECKOUT_TTL_MS;
    db.pendingCheckouts = (db.pendingCheckouts || []).filter(
      (p) => new Date(p.createdAt).getTime() > cutoff
    );
    db.pendingCheckouts.push(pending);
  });
}

/**
 * Turns a verified payment into an order exactly once. The browser and the webhook both call
 * this; whichever is second gets the existing order. Returns null if the checkout is unknown.
 */
export async function completePaidCheckout(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  paidPaise?: number;
  source: string;
}): Promise<{ order: Order; created: boolean } | null> {
  return mutateDb((db) => {
    const existing = db.orders.find(
      (o) =>
        o.razorpayOrderId === params.razorpayOrderId ||
        o.paymentReferenceId === params.razorpayPaymentId
    );
    if (existing) return { order: existing, created: false };

    const pending = (db.pendingCheckouts || []).find(
      (p) => p.razorpayOrderId === params.razorpayOrderId
    );
    if (!pending) return null;
    if (params.paidPaise !== undefined && params.paidPaise < pending.amountPaise) {
      throw new Error('Captured amount is lower than the order total.');
    }

    const order = recordOrder(db, pending, {
      status: 'Paid',
      referenceId: sanitizeText(params.razorpayPaymentId, 80),
      razorpayOrderId: params.razorpayOrderId,
      note: `Razorpay ${pending.paymentMode} payment verified by ${params.source} (${params.razorpayPaymentId})`,
    });
    db.pendingCheckouts = db.pendingCheckouts!.filter((p) => p !== pending);
    return { order, created: true };
  });
}

export async function createOrder(
  input: CreateOrderInput
): Promise<{ order: Order; created: boolean }> {
  if (input.paymentMode === 'COD') {
    const order = await mutateDb((db) =>
      recordOrder(db, buildCheckoutDraft(db, input), {
        status: 'COD Pending',
        referenceId: 'COD',
        note: 'Order placed via Cash on Delivery',
      })
    );
    return { order, created: true };
  }

  const db = await getDb();
  const rzpConfig = getRazorpayConfig(
    db.settings.shippingAndPayments.razorpayKeyIdPlaceholder
  );
  if (!rzpConfig.isConfigured) {
    throw new Error('Online payment is currently unavailable.');
  }
  if (!input.razorpay) {
    throw new Error('Missing payment gateway verification signature.');
  }

  const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = input.razorpay;
  if (
    !verifyRazorpayPaymentSignature({
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
      keySecret: rzpConfig.keySecret,
    })
  ) {
    throw new Error('Payment signature verification failed.');
  }

  // Items, prices and address come from the checkout saved before payment, not from the browser.
  const result = await completePaidCheckout({
    razorpayOrderId,
    razorpayPaymentId,
    source: 'checkout',
  });
  if (!result) {
    throw new Error('We could not find the checkout for this payment.');
  }
  return result;
}

export interface UpdateOrderPatch {
  fulfillmentStatus?: FulfillmentStatus;
  paymentStatus?: PaymentStatus;
  adminNote?: string;
  courierName?: string;
  awbNumber?: string;
  trackingUrl?: string;
  ndrReason?: string;
  timelineNote?: string;
}

export async function updateOrder(
  orderId: string,
  patch: UpdateOrderPatch
): Promise<Order | null> {
  return mutateDb((db) => {
    const order = db.orders.find((o) => o.id === orderId);
    if (!order) return null;

    const now = new Date().toISOString();
    const prevStatus = order.fulfillmentStatus;

    if (patch.fulfillmentStatus && patch.fulfillmentStatus !== prevStatus) {
      order.fulfillmentStatus = patch.fulfillmentStatus;

      if (patch.fulfillmentStatus === 'Shipped' && !order.tracking.shippedAt) {
        order.tracking.shippedAt = now;
      }
      if (patch.fulfillmentStatus === 'Delivered') {
        order.tracking.deliveredAt = now;
        if (order.paymentMode === 'COD' && order.paymentStatus === 'COD Pending') {
          order.paymentStatus = 'Paid';
        }
      }

      if (patch.fulfillmentStatus === 'Cancelled' && prevStatus !== 'Cancelled') {
        for (const item of order.items) {
          const prod = db.products.find((p) => p.id === item.productId);
          const sz = prod?.sizes.find((s) => s.size === item.size);
          if (sz) sz.stock += item.stockDeducted ?? item.quantity;
        }
      }

      // Reopening a cancelled order takes its pieces back out of stock.
      if (prevStatus === 'Cancelled') {
        for (const item of order.items) {
          const prod = db.products.find((p) => p.id === item.productId);
          const sz = prod?.sizes.find((s) => s.size === item.size);
          if (!sz || sz.stock < item.quantity) {
            throw new Error(
              `Cannot reopen: ${item.title} (${item.size}) has only ${Math.max(0, sz?.stock ?? 0)} in stock.`
            );
          }
          sz.stock -= item.quantity;
          item.stockDeducted = item.quantity;
        }
      }

      order.timeline.push({
        status: patch.fulfillmentStatus,
        timestamp: now,
        note: sanitizeText(patch.timelineNote, 300) || undefined,
      });
    }

    if (patch.paymentStatus) order.paymentStatus = patch.paymentStatus;
    if (patch.adminNote !== undefined) order.adminNote = sanitizeText(patch.adminNote, 1000);
    if (patch.courierName !== undefined)
      order.tracking.courierName = sanitizeText(patch.courierName, 100);
    if (patch.awbNumber !== undefined)
      order.tracking.awbNumber = sanitizeText(patch.awbNumber, 80);
    if (patch.trackingUrl !== undefined)
      order.tracking.trackingUrl = sanitizeText(patch.trackingUrl, 400);
    if (patch.ndrReason !== undefined)
      order.tracking.ndrReason = sanitizeText(patch.ndrReason, 300);

    return order;
  });
}

export async function updateReturnRequest(
  requestId: string,
  patch: Partial<ReturnExchangeRequest> & { restockNow?: boolean }
): Promise<ReturnExchangeRequest | null> {
  return mutateDb((db) => {
    const req = db.returnRequests.find((r) => r.id === requestId);
    if (!req) return null;

    if (patch.status) req.status = patch.status;
    if (patch.resolutionNote !== undefined) {
      req.resolutionNote = sanitizeText(patch.resolutionNote, 500);
    }

    if (patch.restockNow && !req.restocked) {
      for (const product of db.products) {
        const sizeObj = product.sizes.find((s) => s.sku && s.sku === req.sku);
        if (sizeObj) {
          sizeObj.stock += 1;
          req.restocked = true;
          break;
        }
      }
    }

    return req;
  });
}

export async function createReturnRequest(
  payload: Omit<ReturnExchangeRequest, 'id' | 'createdAt' | 'restocked' | 'status'>,
  /** Throws to refuse the request; runs inside the write so duplicates cannot slip through. */
  assertAllowed?: (db: KalaDatabase) => void
): Promise<ReturnExchangeRequest> {
  return mutateDb((db) => {
    assertAllowed?.(db);
    const created: ReturnExchangeRequest = {
      orderId: sanitizeText(payload.orderId, 64),
      orderNumber: sanitizeText(payload.orderNumber, 40).toUpperCase(),
      customerName: sanitizeText(payload.customerName, 120),
      customerPhone: sanitizeText(payload.customerPhone, 24),
      itemTitle: sanitizeText(payload.itemTitle, 160),
      sku: sanitizeText(payload.sku, 64),
      originalSize: payload.originalSize,
      requestedSize: payload.requestedSize,
      type: payload.type === 'Return' ? 'Return' : 'Size Exchange',
      reason: sanitizeText(payload.reason, 600),
      id: `ret-${Date.now()}`,
      status: 'Pending Review',
      restocked: false,
      createdAt: new Date().toISOString(),
    };
    db.returnRequests.unshift(created);
    return created;
  });
}

export async function upsertCoupon(coupon: Coupon): Promise<Coupon> {
  return mutateDb((db) => {
    const idx = db.coupons.findIndex((c) => c.id === coupon.id);
    if (idx >= 0) db.coupons[idx] = coupon;
    else db.coupons.unshift(coupon);
    return coupon;
  });
}

export async function deleteCoupon(couponId: string): Promise<boolean> {
  return mutateDb((db) => {
    const before = db.coupons.length;
    db.coupons = db.coupons.filter((c) => c.id !== couponId);
    return db.coupons.length < before;
  });
}

export async function updateCustomerNotes(
  customerId: string,
  notes: string
): Promise<Customer | null> {
  return mutateDb((db) => {
    const c = db.customers.find((cust) => cust.id === customerId);
    if (!c) return null;
    c.notes = sanitizeText(notes, 1000);
    return c;
  });
}

export async function createHelpdeskTicket(payload: {
  name: string;
  email: string;
  phone: string;
  orderNumber?: string;
  subject: string;
  message: string;
}): Promise<HelpdeskTicket> {
  return mutateDb((db) => {
    if (!Array.isArray(db.helpdeskTickets)) db.helpdeskTickets = [];
    const seq = 101 + db.helpdeskTickets.length;
    const ticket: HelpdeskTicket = {
      id: `tkt-${Date.now()}`,
      ticketNumber: `HD-${new Date().getFullYear()}-${seq}`,
      name: sanitizeText(payload.name, 120),
      email: sanitizeText(payload.email, 160),
      phone: sanitizeText(payload.phone, 24),
      orderNumber: sanitizeText(payload.orderNumber, 40).toUpperCase() || undefined,
      subject: sanitizeText(payload.subject, 160),
      message: sanitizeText(payload.message, 1500),
      status: 'Open',
      createdAt: new Date().toISOString(),
    };
    db.helpdeskTickets.unshift(ticket);
    return ticket;
  });
}

export async function updateHelpdeskTicket(
  ticketId: string,
  patch: {
    status?: HelpdeskTicketStatus;
    adminNote?: string;
    replyText?: string;
  }
): Promise<HelpdeskTicket | null> {
  return mutateDb((db) => {
    if (!Array.isArray(db.helpdeskTickets)) db.helpdeskTickets = [];
    const ticket = db.helpdeskTickets.find((t) => t.id === ticketId);
    if (!ticket) return null;
    if (patch.status) ticket.status = patch.status;
    if (patch.adminNote !== undefined) {
      ticket.adminNote = sanitizeText(patch.adminNote, 1000);
    }
    if (patch.replyText !== undefined) {
      ticket.replyText = sanitizeText(patch.replyText, 1500);
      if (ticket.replyText) {
        ticket.repliedAt = new Date().toISOString();
      }
    }
    return ticket;
  });
}

export async function deleteHelpdeskTicket(ticketId: string): Promise<boolean> {
  return mutateDb((db) => {
    if (!Array.isArray(db.helpdeskTickets)) return false;
    const before = db.helpdeskTickets.length;
    db.helpdeskTickets = db.helpdeskTickets.filter((t) => t.id !== ticketId);
    return db.helpdeskTickets.length < before;
  });
}
