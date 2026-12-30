import { NextResponse } from 'next/server';
import { buildCheckoutDraft, CreateOrderInput, getDb, savePendingCheckout } from '@/lib/db';
import { createRazorpayOrderOnGateway, getRazorpayConfig } from '@/lib/razorpay';
import {
  checkRateLimit,
  getClientIp,
  validateDeliveryAddress,
  verifySameOrigin,
} from '@/lib/security';

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden cross-origin request.' }, { status: 403 });
  }

  const ip = getClientIp(request);
  const limit = checkRateLimit(`pay_init:${ip}`, 30, 10 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many payment attempts. Please try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }

  try {
    const body = (await request.json()) as CreateOrderInput;

    if (
      body.paymentMode !== 'UPI' &&
      body.paymentMode !== 'Card' &&
      body.paymentMode !== 'Netbanking / Other'
    ) {
      return NextResponse.json(
        { error: 'Payment gateway session is only for online payments.' },
        { status: 400 }
      );
    }

    const addressError = validateDeliveryAddress(body.address);
    if (addressError) {
      return NextResponse.json({ error: addressError }, { status: 400 });
    }

    const db = await getDb();
    const rzp = getRazorpayConfig(
      db.settings.shippingAndPayments.razorpayKeyIdPlaceholder
    );
    if (!rzp.isConfigured) {
      return NextResponse.json(
        { error: 'Online payment is currently unavailable. Please choose Cash on Delivery.' },
        { status: 503 }
      );
    }

    const draft = buildCheckoutDraft(db, body);
    const gatewayOrder = await createRazorpayOrderOnGateway({
      keyId: rzp.keyId,
      keySecret: rzp.keySecret,
      amountPaise: draft.amountPaise,
      receipt: `ks_rcpt_${Date.now()}`,
      notes: {
        store: db.settings.storeName,
        mode: body.paymentMode,
      },
    });

    await savePendingCheckout({
      ...draft,
      razorpayOrderId: gatewayOrder.id,
      createdAt: new Date().toISOString(),
    });

    return NextResponse.json({
      ok: true,
      keyId: rzp.keyId,
      razorpayOrderId: gatewayOrder.id,
      amountPaise: gatewayOrder.amount,
      currency: gatewayOrder.currency,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to initiate payment.' },
      { status: 400 }
    );
  }
}
