'use client';

import React, { useEffect, useState } from 'react';

const inputCls =
  'w-full border border-[#E5E0D8] bg-[#FAF8F5] px-3 py-2 text-xs focus:border-[#8C4A32] focus:outline-none';
const labelCls = 'block text-[11px] uppercase tracking-wider text-[#6A635B] mb-1';

export function AdminTwoStep() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/admin/two-step', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setEnabled(Boolean(d.enabled)))
      .catch(() => undefined);
  }, []);

  const send = async (action: 'start' | 'confirm' | 'disable') => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/two-step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, currentPassword: password, secret: setup?.secret, code }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not update two-step login.');
      } else if (action === 'start') {
        setSetup({ secret: data.secret, qr: data.qr });
      } else {
        setEnabled(Boolean(data.enabled));
        setBackupCodes(data.backupCodes || []);
        setSetup(null);
        setPassword('');
        setCode('');
      }
    } catch {
      setError('Unable to reach the server.');
    } finally {
      setBusy(false);
    }
  };

  if (enabled === null) return null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (enabled && !window.confirm('Turn off two-step login? A password alone will be enough.')) {
          return;
        }
        send(enabled ? 'disable' : setup ? 'confirm' : 'start');
      }}
      className="border border-[#E5E0D8] bg-[#FAF8F5] p-6 space-y-4"
    >
      <h3 className="font-editorial text-xl text-[#1F1D1B]">Two-Step Login</h3>
      <p className="text-[#6A635B]">
        {enabled
          ? 'On. Signing in needs your password and a code from your phone.'
          : 'Off. Turn it on so a stolen password is not enough to open this dashboard.'}
      </p>

      {backupCodes.length > 0 && (
        <div className="border border-[#5D634A] bg-[#5D634A]/10 p-4 text-[#3F4431]">
          <p className="font-medium">
            Write these backup codes down now. They are shown only once, and each works once if you
            lose your phone.
          </p>
          <p className="mt-2 grid grid-cols-2 gap-1 font-mono text-sm sm:grid-cols-4">
            {backupCodes.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </p>
        </div>
      )}

      {setup ? (
        <>
          <p className="text-[#1F1D1B]">
            Scan this with Google Authenticator or a similar app, then enter the 6-digit code it
            shows.
          </p>
          <img src={setup.qr} alt="Setup code for your authenticator app" className="h-44 w-44" />
          <p className="text-[#6A635B]">
            Can&apos;t scan? Enter this key:{' '}
            <code className="break-all text-[#1F1D1B]">{setup.secret}</code>
          </p>
          <div className="max-w-xs">
            <label htmlFor="two-step-code" className={labelCls}>
              6-Digit Code *
            </label>
            <input
              id="two-step-code"
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              className={inputCls}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
        </>
      ) : (
        <div className="max-w-sm">
          <label htmlFor="two-step-password" className={labelCls}>
            Your Admin Password *
          </label>
          <input
            id="two-step-password"
            type="password"
            required
            autoComplete="current-password"
            className={inputCls}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="border border-[#8C4A32] bg-[#8C4A32]/10 p-3 text-[#8C4A32]"
        >
          {error}
        </div>
      )}

      <button
        type="submit"
        disabled={busy}
        className="bg-[#1F1D1B] px-5 py-2 uppercase tracking-[0.15em] text-[#FAF8F5] hover:bg-[#8C4A32] disabled:opacity-50"
      >
        {enabled ? 'Turn Off' : setup ? 'Confirm & Turn On' : 'Set Up'}
      </button>
    </form>
  );
}
