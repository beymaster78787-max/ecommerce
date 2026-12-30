import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  ADMIN_COOKIE_NAME,
  createSessionToken,
  revokeSessionToken,
  verifyAdminCredentials,
} from '@/lib/auth';
import {
  checkRateLimit,
  clearRateLimit,
  getClientIp,
  verifySameOrigin,
} from '@/lib/security';
import { consumeTwoStepCode, isTwoStepEnabled } from '@/lib/twoStep';

const MAX_LOGIN_ATTEMPTS = 5;
// The IP address can be faked, so failed sign-ins are also capped across all addresses.
const MAX_TOTAL_LOGIN_ATTEMPTS = 50;
const TOTAL_RATE_KEY = 'admin_login:all';
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden cross-origin request.' }, { status: 403 });
  }

  const ip = getClientIp(request);
  const rateKey = `admin_login:${ip}`;
  const ipLimit = checkRateLimit(rateKey, MAX_LOGIN_ATTEMPTS, LOGIN_WINDOW_MS);
  const limit = ipLimit.allowed
    ? checkRateLimit(TOTAL_RATE_KEY, MAX_TOTAL_LOGIN_ATTEMPTS, LOGIN_WINDOW_MS)
    : ipLimit;
  if (!limit.allowed) {
    return NextResponse.json(
      {
        error: `Too many failed sign-in attempts. Please wait ${Math.ceil(
          limit.retryAfterSeconds / 60
        )} minute(s) before trying again.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(limit.retryAfterSeconds) },
      }
    );
  }

  try {
    const body = (await request.json()) as {
      email?: string;
      password?: string;
      code?: string;
    };
    const email = (body.email || '').trim().toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !password || email.length > 160 || password.length > 200) {
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
    }

    const ok = verifyAdminCredentials(email, password);
    if (!ok) {
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
    }

    if (isTwoStepEnabled()) {
      const code = typeof body.code === 'string' ? body.code.trim().slice(0, 40) : '';
      if (!code) {
        return NextResponse.json(
          { needsCode: true, error: 'Enter the code from your authenticator app.' },
          { status: 401 }
        );
      }
      if (!consumeTwoStepCode(code)) {
        return NextResponse.json(
          { needsCode: true, error: 'That code is not right or was already used.' },
          { status: 401 }
        );
      }
    }

    clearRateLimit(rateKey);
    clearRateLimit(TOTAL_RATE_KEY);
    const token = createSessionToken(email);
    const res = NextResponse.json({ ok: true, email });
    res.cookies.set(ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 12,
    });
    return res;
  } catch {
    return NextResponse.json({ error: 'Unable to sign in.' }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden cross-origin request.' }, { status: 403 });
  }
  revokeSessionToken((await cookies()).get(ADMIN_COOKIE_NAME)?.value);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return res;
}
