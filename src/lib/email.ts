import nodemailer from 'nodemailer';
import { formatINR } from './format';
import { readStoreSecrets, StoreSecrets } from './secrets';
import { Order, StoreSettings } from './types';

type MailConfig = NonNullable<StoreSecrets['smtp']>;

export function getMailConfig(): MailConfig | null {
  // The account saved in the admin dashboard wins over the server's environment.
  const saved = readStoreSecrets().secrets.smtp;
  if (saved) return saved;
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const from = (process.env.EMAIL_FROM || user).trim();
  const port = Number(process.env.SMTP_PORT) || 587;
  return host && from ? { host, port, user, pass, from } : null;
}

async function deliver(
  config: MailConfig,
  settings: StoreSettings,
  to: string,
  subject: string,
  text: string
) {
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    auth: config.user ? { user: config.user, pass: config.pass } : undefined,
    connectionTimeout: 10_000,
    socketTimeout: 15_000,
  });
  await transport.sendMail({
    from: { name: settings.storeName, address: config.from },
    replyTo: settings.supportEmail || undefined,
    to: { name: '', address: to },
    subject,
    text,
  });
}

/** Never throws: a mail problem must not affect an order that is already saved. */
async function sendMail(settings: StoreSettings, to: string, subject: string, text: string) {
  const config = getMailConfig();
  if (!config || !to) return;
  try {
    await deliver(config, settings, to, subject, text);
  } catch (err) {
    console.error('Email not sent:', err instanceof Error ? err.message : err);
  }
}

/** Returns what went wrong, or null if the mail server accepted the message. */
export async function sendTestEmail(
  config: MailConfig,
  settings: StoreSettings,
  to: string
): Promise<string | null> {
  try {
    await deliver(
      config,
      settings,
      to,
      `${settings.storeName}: test email`,
      'Order emails are working. You can delete this message.'
    );
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : 'Unknown error';
  }
}

function orderSummary(order: Order, settings: StoreSettings): string {
  const money = (amount: number) => formatINR(amount, settings.currencySymbol);
  const { address } = order;
  return [
    ...order.items.map(
      (i) => `${i.title} - ${i.colorName}, size ${i.size} x ${i.quantity}: ${money(i.price * i.quantity)}`
    ),
    '',
    order.discountAmount > 0 ? `Discount: -${money(order.discountAmount)}` : '',
    `Shipping: ${order.shippingFee > 0 ? money(order.shippingFee) : 'Free'}`,
    order.codFee > 0 ? `COD handling: ${money(order.codFee)}` : '',
    `Total: ${money(order.total)} (${order.paymentMode}, ${order.paymentStatus})`,
    '',
    'Delivering to:',
    address.fullName,
    [address.line1, address.line2].filter(Boolean).join(', '),
    `${address.city}, ${address.state} ${address.pincode}`,
  ]
    .filter((line, i, all) => line !== '' || all[i - 1] !== '')
    .join('\n');
}

export async function sendOrderPlacedEmails(order: Order, settings: StoreSettings) {
  const summary = orderSummary(order, settings);
  await Promise.all([
    sendMail(
      settings,
      order.address.email,
      `Your ${settings.storeName} order ${order.orderNumber}`,
      `Hello ${order.address.fullName},\n\nThank you for your order ${order.orderNumber}.\n\n${summary}\n\nTo follow your order, open "Track Order" on our website and enter your order number and mobile number.\n\n${settings.storeName}`
    ),
    sendMail(
      settings,
      settings.supportEmail,
      `New order ${order.orderNumber}`,
      `${order.adminNote ? `${order.adminNote}\n\n` : ''}${summary}\nPhone: ${order.address.phone}`
    ),
  ]);
}

export async function sendOrderShippedEmail(order: Order, settings: StoreSettings) {
  const { courierName, awbNumber, trackingUrl } = order.tracking;
  const details = [
    courierName && `Courier: ${courierName}`,
    awbNumber && `Tracking number: ${awbNumber}`,
    trackingUrl && `Track: ${trackingUrl}`,
  ].filter(Boolean);
  await sendMail(
    settings,
    order.address.email,
    `Your ${settings.storeName} order ${order.orderNumber} has shipped`,
    `Hello ${order.address.fullName},\n\nYour order ${order.orderNumber} is on its way.\n\n${
      details.length
        ? details.join('\n')
        : 'Tracking details will appear under "Track Order" on our website.'
    }\n\n${settings.storeName}`
  );
}
