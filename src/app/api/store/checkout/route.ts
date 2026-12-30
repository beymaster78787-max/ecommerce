import { after, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createOrder, CreateOrderInput, getDb } from '@/lib/db';
import { sendOrderPlacedEmails } from '@/lib/email';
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
  const limit = checkRateLimit(`checkout:${ip}`, 15, 10 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many checkout submissions. Please wait a few minutes.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }

  try {
    const body = (await request.json()) as CreateOrderInput;
    const addressError = validateDeliveryAddress(body.address);
    if (addressError) {
      return NextResponse.json({ error: addressError }, { status: 400 });
    }

    if (!['UPI', 'Card', 'Netbanking / Other', 'COD'].includes(body.paymentMode)) {
      return NextResponse.json(
        { error: 'Invalid payment method selected.' },
        { status: 400 }
      );
    }

    const { order, created } = await createOrder(body);
    if (created) {
      after(async () => sendOrderPlacedEmails(order, (await getDb()).settings));
    }
    revalidatePath('/', 'layout');
    return NextResponse.json({ ok: true, order });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to place order.' },
      { status: 400 }
    );
  }
}
