import crypto from 'crypto';
import { readStoreSecrets } from './secrets';
import { KalaDatabase, PaymentMode, SizeCode } from './types';

export interface CartLineInput {
  productId: string;
  size: SizeCode;
  quantity: number;
  colorName?: string;
}

export interface ComputedOrderQuote {
  subtotal: number;
  discountAmount: number;
  appliedCouponCode?: string;
  shippingFee: number;
  codFee: number;
  total: number;
  amountPaise: number;
}

export function getRazorpayConfig(settingsKeyId?: string) {
  // Keys saved in the admin dashboard win over the server's environment.
  const saved = readStoreSecrets().secrets.razorpay;
  const keyId = (saved?.keyId || process.env.RAZORPAY_KEY_ID || settingsKeyId || '').trim();
  const keySecret = (saved?.keySecret || process.env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = (
    saved?.webhookSecret ||
    process.env.RAZORPAY_WEBHOOK_SECRET ||
    ''
  ).trim();

  return {
    keyId,
    keySecret,
    webhookSecret,
    isConfigured: Boolean(keyId && keySecret),
    hasWebhookSecret: Boolean(webhookSecret),
  };
}

/** Asks Razorpay whether a key pair works. Returns what is wrong, or null if it is fine. */
export async function checkRazorpayKeys(keyId: string, keySecret: string): Promise<string | null> {
  try {
    const res = await fetch('https://api.razorpay.com/v1/payments?count=1', {
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return null;
    return res.status === 401
      ? 'Razorpay did not accept this Key ID and Key Secret. Copy both again.'
      : `Razorpay could not check these keys (error ${res.status}). Try again later.`;
  } catch {
    return 'Could not reach Razorpay to check these keys. Try again.';
  }
}

export function computeServerOrderQuote(
  db: KalaDatabase,
  items: CartLineInput[],
  paymentMode: PaymentMode,
  couponCode?: string
): ComputedOrderQuote {
  if (!Array.isArray(items) || items.length === 0 || items.length > 30) {
    throw new Error('Your bag is empty or exceeds maximum distinct line items.');
  }

  let subtotal = 0;
  // Colours of a dress share one stock count per size, so add up every line for that size.
  const requestedBySize = new Map<string, number>();

  for (const item of items) {
    if (
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 20
    ) {
      throw new Error('Invalid item quantity.');
    }

    const product = db.products.find((p) => p.id === item.productId && p.active);
    if (!product) {
      throw new Error('One of the selected dresses is no longer available.');
    }
    if (!Number.isFinite(product.price) || product.price < 0) {
      throw new Error(`Invalid price configured for ${product.title}.`);
    }

    const sizeEntry = product.sizes.find((s) => s.size === item.size);
    const stockKey = JSON.stringify([item.productId, item.size]);
    const requested = (requestedBySize.get(stockKey) || 0) + item.quantity;
    requestedBySize.set(stockKey, requested);
    if (!sizeEntry || sizeEntry.stock < requested) {
      throw new Error(
        `${product.title} (${item.size}) only has ${Math.max(0, sizeEntry?.stock ?? 0)} piece(s) left in stock.`
      );
    }

    subtotal += product.price * item.quantity;
  }

  const rules = db.settings.shippingAndPayments;
  if (paymentMode === 'UPI' && !rules.upiEnabled) {
    throw new Error('UPI payments are currently disabled.');
  }
  if (paymentMode === 'Card' && !rules.cardEnabled) {
    throw new Error('Card payments are currently disabled.');
  }
  if (paymentMode === 'Netbanking / Other' && rules.otherOnlineEnabled === false) {
    throw new Error('Netbanking / Other online payments are currently disabled.');
  }
  if (paymentMode === 'COD' && !rules.codEnabled) {
    throw new Error('Cash on Delivery is currently unavailable.');
  }

  let discountAmount = 0;
  let appliedCouponCode: string | undefined;

  if (couponCode && couponCode.trim()) {
    const normalized = couponCode.trim().toUpperCase();
    const coupon = db.coupons.find(
      (c) => c.active && c.code.toUpperCase() === normalized
    );
    if (coupon && subtotal >= coupon.minOrderAmount) {
      discountAmount =
        coupon.type === 'percentage'
          ? Math.round((subtotal * Math.min(100, Math.max(0, coupon.value))) / 100)
          : Math.min(subtotal, Math.max(0, coupon.value));
      appliedCouponCode = coupon.code;
    }
  }

  const afterDiscount = Math.max(0, subtotal - discountAmount);
  const shippingFee =
    rules.freeShippingThreshold > 0 && afterDiscount >= rules.freeShippingThreshold
      ? 0
      : Math.max(0, rules.standardShippingFee);

  const codFee = paymentMode === 'COD' ? Math.max(0, rules.codFee) : 0;

  if (
    paymentMode === 'COD' &&
    rules.codMaxAmount > 0 &&
    afterDiscount + shippingFee > rules.codMaxAmount
  ) {
    throw new Error(
      `Cash on Delivery is supported up to ₹${rules.codMaxAmount.toLocaleString('en-IN')}.`
    );
  }

  const total = afterDiscount + shippingFee + codFee;
  const amountPaise = Math.round(total * 100);

  return {
    subtotal,
    discountAmount,
    appliedCouponCode,
    shippingFee,
    codFee,
    total,
    amountPaise,
  };
}

export async function createRazorpayOrderOnGateway(params: {
  keyId: string;
  keySecret: string;
  amountPaise: number;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<{ id: string; amount: number; currency: string }> {
  if (params.amountPaise < 100) {
    throw new Error('Order total must be at least ₹1.00 for online payment.');
  }

  const basicAuth = Buffer.from(`${params.keyId}:${params.keySecret}`).toString('base64');
  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: params.amountPaise,
      currency: 'INR',
      receipt: params.receipt,
      payment_capture: 1,
      notes: params.notes || {},
    }),
  });

  const data = await response.json();
  if (!response.ok || !data?.id) {
    const msg =
      data?.error?.description ||
      'Unable to initialize payment order with Razorpay.';
    throw new Error(msg);
  }

  return {
    id: String(data.id),
    amount: Number(data.amount),
    currency: String(data.currency || 'INR'),
  };
}

export function verifyRazorpayPaymentSignature(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  keySecret: string;
}): boolean {
  if (
    !params.razorpayOrderId ||
    !params.razorpayPaymentId ||
    !params.razorpaySignature ||
    !params.keySecret
  ) {
    return false;
  }
  const message = `${params.razorpayOrderId}|${params.razorpayPaymentId}`;
  const expectedHex = crypto
    .createHmac('sha256', params.keySecret)
    .update(message)
    .digest('hex');

  const sigBuf = Buffer.from(params.razorpaySignature, 'utf8');
  const expBuf = Buffer.from(expectedHex, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function verifyRazorpayWebhookSignature(
  rawBody: string,
  signatureHeader: string,
  webhookSecret: string
): boolean {
  if (!rawBody || !signatureHeader || !webhookSecret) return false;
  const expectedHex = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');
  const sigBuf = Buffer.from(signatureHeader, 'utf8');
  const expBuf = Buffer.from(expectedHex, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}
