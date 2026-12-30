import { after, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { completePaidCheckout, getDb, mutateDb } from '@/lib/db';
import { sendOrderPlacedEmails } from '@/lib/email';
import {
  getRazorpayConfig,
  verifyRazorpayWebhookSignature,
} from '@/lib/razorpay';

export async function POST(request: Request) {
  const signature = request.headers.get('x-razorpay-signature') || '';
  const rawBody = await request.text();
  const rzp = getRazorpayConfig();

  if (!rzp.hasWebhookSecret) {
    return NextResponse.json(
      { error: 'Webhook secret not configured.' },
      { status: 503 }
    );
  }

  const valid = verifyRazorpayWebhookSignature(
    rawBody,
    signature,
    rzp.webhookSecret
  );
  if (!valid) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  }

  try {
    const event = JSON.parse(rawBody) as {
      event?: string;
      payload?: {
        payment?: {
          entity?: {
            id?: string;
            order_id?: string;
            status?: string;
            amount?: number;
          };
        };
      };
    };

    const paymentId = event.payload?.payment?.entity?.id;
    const razorpayOrderId = event.payload?.payment?.entity?.order_id;
    const eventType = event.event || '';

    // Creates the order when the customer paid but their browser never reported back.
    if (
      paymentId &&
      razorpayOrderId &&
      (eventType === 'payment.captured' || eventType === 'order.paid')
    ) {
      const result = await completePaidCheckout({
        razorpayOrderId,
        razorpayPaymentId: paymentId,
        paidPaise: Number(event.payload?.payment?.entity?.amount) || 0,
        source: 'webhook',
      });
      if (!result) {
        console.error(`Razorpay payment ${paymentId} has no saved checkout (${razorpayOrderId}).`);
      } else if (result.created) {
        const { order } = result;
        after(async () => sendOrderPlacedEmails(order, (await getDb()).settings));
        revalidatePath('/', 'layout');
      }
    }

    if (paymentId) {
      await mutateDb((db) => {
        const order = db.orders.find((o) => o.paymentReferenceId === paymentId);
        if (!order) return;

        const now = new Date().toISOString();
        if (eventType === 'payment.captured' && order.paymentStatus === 'Failed') {
          order.paymentStatus = 'Paid';
          order.timeline.push({
            status: order.fulfillmentStatus,
            timestamp: now,
            note: `Razorpay webhook confirmed capture (${paymentId})`,
          });
        } else if (eventType === 'payment.failed') {
          order.paymentStatus = 'Failed';
          order.timeline.push({
            status: order.fulfillmentStatus,
            timestamp: now,
            note: `Razorpay webhook reported failure (${paymentId})`,
          });
        } else if (eventType.startsWith('refund.')) {
          order.paymentStatus = 'Refunded';
          order.timeline.push({
            status: order.fulfillmentStatus,
            timestamp: now,
            note: `Razorpay refund processed (${paymentId})`,
          });
        }
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    // A non-2xx reply makes Razorpay retry the event.
    console.error('Razorpay webhook failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Unable to process webhook.' }, { status: 500 });
  }
}
