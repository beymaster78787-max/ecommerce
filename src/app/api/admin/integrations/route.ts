import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getEffectiveAdminEmail, isAdminAuthenticated, verifyAdminCredentials } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { getMailConfig, sendTestEmail } from '@/lib/email';
import { checkRazorpayKeys, getRazorpayConfig } from '@/lib/razorpay';
import { readStoreSecrets, updateStoreSecrets } from '@/lib/secrets';
import { checkRateLimit, validateEmail, verifySameOrigin } from '@/lib/security';

/** Secrets themselves are never sent back, only whether they are set. */
function currentStatus() {
  const { secrets, unreadable } = readStoreSecrets();
  const rzp = getRazorpayConfig();
  const mail = getMailConfig();
  return {
    unreadable,
    razorpay: {
      keyId: rzp.keyId,
      hasKeySecret: Boolean(rzp.keySecret),
      hasWebhookSecret: rzp.hasWebhookSecret,
      savedInAdmin: Boolean(secrets.razorpay),
    },
    email: {
      host: mail?.host || '',
      port: mail?.port || 587,
      user: mail?.user || '',
      from: mail?.from || '',
      hasPassword: Boolean(mail?.pass),
      savedInAdmin: Boolean(secrets.smtp),
    },
  };
}

export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json(currentStatus());
}

const text = (value: unknown, max = 200) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

export async function PUT(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden cross-origin request.' }, { status: 403 });
  }
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!checkRateLimit('admin_integrations', 20, 15 * 60 * 1000).allowed) {
    return NextResponse.json(
      { error: 'Too many attempts. Please wait a few minutes.' },
      { status: 429 }
    );
  }

  const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

  try {
    const body = (await request.json()) as Record<string, unknown>;

    // Whoever controls these keys receives the money, so a signed-in session is not enough.
    const password = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    if (!password || !verifyAdminCredentials(getEffectiveAdminEmail(), password)) {
      return fail('Admin password is incorrect.', 403);
    }

    if (body.section === 'razorpay') {
      if (body.remove === true) {
        updateStoreSecrets({ razorpay: undefined });
      } else {
        const current = getRazorpayConfig();
        const keyId = text(body.keyId);
        const sameKey = keyId === current.keyId;
        const keySecret = text(body.keySecret) || (sameKey ? current.keySecret : '');
        const webhookSecret = text(body.webhookSecret) || current.webhookSecret;
        if (!/^rzp_(test|live)_[A-Za-z0-9]+$/.test(keyId)) {
          return fail('The Key ID should start with rzp_test_ or rzp_live_.');
        }
        if (!keySecret) return fail('Enter the Key Secret that belongs to this Key ID.');
        const problem = await checkRazorpayKeys(keyId, keySecret);
        if (problem) return fail(problem);
        updateStoreSecrets({ razorpay: { keyId, keySecret, webhookSecret } });
      }
    } else if (body.section === 'email') {
      if (body.remove === true) {
        updateStoreSecrets({ smtp: undefined });
      } else {
        const current = getMailConfig();
        const host = text(body.host);
        const user = text(body.user);
        const from = text(body.from) || user;
        const port = Number(body.port) || 587;
        const sameAccount = host === current?.host && user === current?.user;
        const pass = text(body.pass) || (sameAccount ? current?.pass || '' : '');
        if (!/^[A-Za-z0-9.-]+$/.test(host)) return fail('Enter the mail server, e.g. smtp.gmail.com.');
        if (!Number.isInteger(port) || port < 1 || port > 65535) return fail('Enter a valid port.');
        if (!validateEmail(from)) return fail('Enter a valid "send from" email address.');
        const smtp = { host, port, user, pass, from };
        const { settings } = await getDb();
        const problem = await sendTestEmail(smtp, settings, getEffectiveAdminEmail());
        if (problem) return fail(`Not saved. The test email failed: ${problem}`);
        updateStoreSecrets({ smtp });
      }
    } else {
      return fail('Unknown section.');
    }

    revalidatePath('/', 'layout');
    return NextResponse.json({ ok: true, ...currentStatus() });
  } catch {
    return fail('Unable to save these settings.');
  }
}
