import { NextResponse } from 'next/server';
import { isAdminAuthenticated } from '@/lib/auth';
import { getDb } from '@/lib/db';

/** Orders, customers, products and settings. Payment and email keys are not included. */
export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const date = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(await getDb(), null, 2), {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="store-backup-${date}.json"`,
    },
  });
}
