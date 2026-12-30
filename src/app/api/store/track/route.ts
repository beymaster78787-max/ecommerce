import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import {
  checkRateLimit,
  getClientIp,
  normalizePhoneDigits,
  sanitizeText,
  verifySameOrigin,
} from '@/lib/security';

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden cross-origin request.' }, { status: 403 });
  }

  const limit = checkRateLimit(`track:${getClientIp(request)}`, 15, 15 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many attempts. Please try again in a few minutes.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }

  try {
    const body = (await request.json()) as { orderNumber?: string; phone?: string };
    const orderNumber = sanitizeText(body.orderNumber, 40).toUpperCase();
    const phone = normalizePhoneDigits(sanitizeText(body.phone, 24)).slice(-10);
    if (!orderNumber || phone.length < 10) {
      return NextResponse.json(
        { error: 'Enter your order number and 10-digit mobile number.' },
        { status: 400 }
      );
    }

    // Capped per order as well, because the caller's IP address can be faked.
    if (!checkRateLimit(`track_order:${orderNumber}`, 30, 15 * 60 * 1000).allowed) {
      return NextResponse.json(
        { error: 'Too many attempts. Please try again in a few minutes.' },
        { status: 429 }
      );
    }

    const db = await getDb();
    const order = db.orders.find(
      (o) =>
        o.orderNumber.toUpperCase() === orderNumber &&
        normalizePhoneDigits(o.address.phone).slice(-10) === phone
    );
    if (!order) {
      return NextResponse.json(
        { error: 'We could not find an order with that number and mobile number.' },
        { status: 404 }
      );
    }

    // Only what the customer needs: no address, email, notes or payment reference.
    return NextResponse.json({
      ok: true,
      order: {
        orderNumber: order.orderNumber,
        createdAt: order.createdAt,
        status: order.fulfillmentStatus,
        paymentStatus: order.paymentStatus,
        total: order.total,
        items: order.items.map(({ title, colorName, size, quantity }) => ({
          title,
          colorName,
          size,
          quantity,
        })),
        courierName: order.tracking.courierName,
        awbNumber: order.tracking.awbNumber,
        trackingUrl: order.tracking.trackingUrl,
        history: order.timeline.map(({ status, timestamp }) => ({ status, timestamp })),
      },
    });
  } catch {
    return NextResponse.json({ error: 'Unable to check this order.' }, { status: 400 });
  }
}
