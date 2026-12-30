import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createReturnRequest, getDb } from '@/lib/db';
import { ALL_SIZES, ReturnRequestType, SizeCode } from '@/lib/types';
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

  const ip = getClientIp(request);
  const limit = checkRateLimit(`returns:${ip}`, 5, 15 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please try again later.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }

  try {
    const body = (await request.json()) as {
      orderNumber?: string;
      customerName?: string;
      customerPhone?: string;
      itemTitle?: string;
      originalSize?: SizeCode;
      requestedSize?: SizeCode;
      type?: ReturnRequestType;
      reason?: string;
    };

    const orderNum = sanitizeText(body.orderNumber, 40).toUpperCase();
    const phoneDigits = normalizePhoneDigits(body.customerPhone || '').slice(-10);
    const reason = sanitizeText(body.reason, 600);

    if (!orderNum || phoneDigits.length < 10 || !reason) {
      return NextResponse.json(
        { error: 'Please complete order number, 10-digit phone number, and reason.' },
        { status: 400 }
      );
    }

    const db = await getDb();
    const matchingOrder = db.orders.find((o) => {
      const orderPhoneDigits = normalizePhoneDigits(o.address.phone).slice(-10);
      return o.orderNumber.toUpperCase() === orderNum && orderPhoneDigits === phoneDigits;
    });

    if (!matchingOrder) {
      return NextResponse.json(
        {
          error:
            'Could not verify an order matching that Order Number and mobile number.',
        },
        { status: 404 }
      );
    }

    const origSize: SizeCode = ALL_SIZES.includes(body.originalSize as SizeCode)
      ? (body.originalSize as SizeCode)
      : matchingOrder.items[0]?.size || 'M';
    const reqSize: SizeCode | undefined =
      body.type === 'Size Exchange' && ALL_SIZES.includes(body.requestedSize as SizeCode)
        ? (body.requestedSize as SizeCode)
        : undefined;

    const askedTitle = sanitizeText(body.itemTitle, 160).toLowerCase();
    const matchedItem =
      matchingOrder.items.find(
        (i) => i.title.toLowerCase() === askedTitle && i.size === body.originalSize
      ) ||
      matchingOrder.items.find((i) => i.title.toLowerCase() === askedTitle) ||
      (askedTitle
        ? matchingOrder.items.find((i) => i.title.toLowerCase().includes(askedTitle))
        : undefined) ||
      (matchingOrder.items.length === 1 ? matchingOrder.items[0] : undefined);
    if (!matchedItem) {
      return NextResponse.json(
        { error: 'Please enter the dress name exactly as shown on your order.' },
        { status: 400 }
      );
    }

    const created = await createReturnRequest(
      {
      orderId: matchingOrder.id,
      orderNumber: matchingOrder.orderNumber,
      customerName: sanitizeText(body.customerName, 120) || matchingOrder.address.fullName,
      customerPhone: matchingOrder.address.phone,
      itemTitle: matchedItem.title,
      sku: matchedItem.sku,
      originalSize: origSize,
      requestedSize: reqSize,
      type: body.type === 'Return' ? 'Return' : 'Size Exchange',
      reason,
      },
      (current) => {
        const order = current.orders.find((o) => o.id === matchingOrder.id);
        if (order?.fulfillmentStatus !== 'Delivered') {
          throw new Error('You can request an exchange or return once your order is delivered.');
        }
        const days = current.settings.shippingAndPayments.exchangeWindowDays;
        const deliveredAt = order.tracking.deliveredAt;
        if (deliveredAt && Date.now() - Date.parse(deliveredAt) > days * 24 * 60 * 60 * 1000) {
          throw new Error(`The ${days}-day exchange window for this order has ended.`);
        }
        const duplicate = current.returnRequests.some(
          (r) =>
            r.orderId === order.id &&
            r.status !== 'Declined' &&
            r.itemTitle === matchedItem.title &&
            r.sku === matchedItem.sku
        );
        if (duplicate) {
          throw new Error('We already have a request for this dress. Contact us to change it.');
        }
      }
    );

    revalidatePath('/admin');
    return NextResponse.json({ ok: true, request: created });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to submit request.' },
      { status: 400 }
    );
  }
}
