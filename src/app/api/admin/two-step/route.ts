import { NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { getEffectiveAdminEmail, isAdminAuthenticated, verifyAdminCredentials } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { checkRateLimit, verifySameOrigin } from '@/lib/security';
import { disableTwoStep, enableTwoStep, generateTotpSecret, isTwoStepEnabled } from '@/lib/twoStep';

export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ enabled: isTwoStepEnabled() });
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden cross-origin request.' }, { status: 403 });
  }
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!checkRateLimit('admin_two_step', 20, 15 * 60 * 1000).allowed) {
    return NextResponse.json(
      { error: 'Too many attempts. Please wait a few minutes.' },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as {
      action?: string;
      currentPassword?: string;
      secret?: string;
      code?: string;
    };
    const email = getEffectiveAdminEmail();
    const password = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    if (!password || !verifyAdminCredentials(email, password)) {
      return NextResponse.json({ error: 'Admin password is incorrect.' }, { status: 403 });
    }

    if (body.action === 'disable') {
      disableTwoStep();
      return NextResponse.json({ ok: true, enabled: false });
    }

    if (isTwoStepEnabled()) {
      return NextResponse.json({ error: 'Two-step login is already on.' }, { status: 400 });
    }

    if (body.action === 'start') {
      const secret = generateTotpSecret();
      const issuer = (await getDb()).settings.storeName || 'Store';
      const uri = `otpauth://totp/${encodeURIComponent(`${issuer}:${email}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
      return NextResponse.json({ ok: true, secret, qr: await QRCode.toDataURL(uri) });
    }

    if (body.action === 'confirm') {
      const code = String(body.code || '').replace(/\s/g, '');
      const backupCodes = enableTwoStep(String(body.secret || ''), code);
      if (!backupCodes) {
        return NextResponse.json(
          { error: 'That code is not right. Enter the newest code from your app.' },
          { status: 400 }
        );
      }
      return NextResponse.json({ ok: true, enabled: true, backupCodes });
    }

    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: 'Unable to update two-step login.' }, { status: 400 });
  }
}
