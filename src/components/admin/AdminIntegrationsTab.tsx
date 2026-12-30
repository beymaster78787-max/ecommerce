'use client';

import React, { useEffect, useState } from 'react';

const inputCls =
  'w-full border border-[#E5E0D8] bg-[#FAF8F5] px-3 py-2 text-xs focus:border-[#8C4A32] focus:outline-none';
const labelCls = 'block text-[11px] uppercase tracking-wider text-[#6A635B] mb-1';
const buttonCls =
  'bg-[#8C4A32] px-5 py-2 uppercase tracking-[0.15em] text-[#FAF8F5] hover:bg-[#723A26] disabled:opacity-50';
const SAVED = 'Saved. Leave blank to keep it.';

interface Status {
  unreadable: boolean;
  razorpay: { keyId: string; hasKeySecret: boolean; hasWebhookSecret: boolean; savedInAdmin: boolean };
  email: {
    host: string;
    port: number;
    user: string;
    from: string;
    hasPassword: boolean;
    savedInAdmin: boolean;
  };
}

type Section = 'razorpay' | 'email';

function Field({
  id,
  label,
  value,
  onChange,
  ...rest
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'id'>) {
  return (
    <div>
      <label htmlFor={id} className={labelCls}>
        {label}
      </label>
      <input
        id={id}
        className={inputCls}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...rest}
      />
    </div>
  );
}

export function AdminIntegrationsTab() {
  const [status, setStatus] = useState<Status | null>(null);
  const [keyId, setKeyId] = useState('');
  const [keySecret, setKeySecret] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [mail, setMail] = useState({ host: '', port: '587', user: '', pass: '', from: '' });
  const [passwords, setPasswords] = useState({ razorpay: '', email: '' });
  const [busy, setBusy] = useState<Section | ''>('');
  const [result, setResult] = useState<{ section: Section; ok: boolean; text: string } | null>(null);
  const [webhookUrl, setWebhookUrl] = useState('');

  const applyStatus = (next: Status) => {
    setStatus(next);
    setKeyId(next.razorpay.keyId);
    setKeySecret('');
    setWebhookSecret('');
    setMail({
      host: next.email.host,
      port: String(next.email.port),
      user: next.email.user,
      pass: '',
      from: next.email.from,
    });
  };

  useEffect(() => {
    setWebhookUrl(`${window.location.origin}/api/store/payment/webhook`);
    fetch('/api/admin/integrations', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && applyStatus(d as Status))
      .catch(() => undefined);
  }, []);

  const save = async (section: Section, payload: Record<string, unknown>, okText: string) => {
    setBusy(section);
    setResult(null);
    try {
      const res = await fetch('/api/admin/integrations', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ section, currentPassword: passwords[section], ...payload }),
      });
      const data = await res.json();
      if (res.ok) {
        applyStatus(data as Status);
        setPasswords((p) => ({ ...p, [section]: '' }));
      }
      setResult({ section, ok: res.ok, text: res.ok ? okText : data.error || 'Could not save.' });
    } catch {
      setResult({ section, ok: false, text: 'Unable to reach the server.' });
    } finally {
      setBusy('');
    }
  };

  const generateWebhookSecret = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    setWebhookSecret(Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''));
  };

  if (!status) return <p className="text-xs text-[#6A635B]">Loading...</p>;

  const online = Boolean(status.razorpay.keyId && status.razorpay.hasKeySecret);
  const isLive = status.razorpay.keyId.startsWith('rzp_live_');
  const emailOn = Boolean(status.email.host);

  const footer = (section: Section, submitLabel: string, canRemove: boolean, removeText: string) => (
    <>
      <div className="max-w-sm">
        <Field
          id={`${section}-admin-password`}
          label="Your Admin Password *"
          type="password"
          required
          autoComplete="current-password"
          value={passwords[section]}
          onChange={(v) => setPasswords((p) => ({ ...p, [section]: v }))}
        />
      </div>
      {result?.section === section && (
        <div
          role="status"
          className={`border p-3 ${
            result.ok
              ? 'border-[#5D634A] bg-[#5D634A]/10 text-[#3F4431]'
              : 'border-[#8C4A32] bg-[#8C4A32]/10 text-[#8C4A32]'
          }`}
        >
          {result.text}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={busy !== ''} className={buttonCls}>
          {busy === section ? 'Checking...' : submitLabel}
        </button>
        {canRemove && (
          <button
            type="button"
            disabled={busy !== '' || !passwords[section]}
            title="Enter your admin password first"
            onClick={() => {
              if (window.confirm(removeText)) save(section, { remove: true }, 'Removed.');
            }}
            className="text-[#8C4A32] underline underline-offset-4 disabled:opacity-50"
          >
            Remove
          </button>
        )}
      </div>
    </>
  );

  return (
    <div className="space-y-8 text-xs">
      <div className="border-b border-[#E5E0D8] pb-4">
        <h2 className="font-editorial text-2xl text-[#1F1D1B]">Payments & Email</h2>
        <p className="text-[#6A635B]">
          Keys are stored encrypted on your server and are never shown again after saving.
        </p>
      </div>

      {status.unreadable && (
        <div className="border border-[#8C4A32] bg-[#8C4A32]/10 p-3 text-[#8C4A32]">
          Your saved keys can no longer be read because the server secret changed. Enter them again.
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(
            'razorpay',
            { keyId, keySecret, webhookSecret },
            'Razorpay accepted these keys. Online payment is on.'
          );
        }}
        className="border border-[#E5E0D8] bg-[#FAF8F5] p-6 space-y-4"
      >
        <h3 className="font-editorial text-xl text-[#1F1D1B]">Razorpay</h3>
        <p className="text-[#1F1D1B]">
          {!online
            ? 'Off. Customers can only choose Cash on Delivery.'
            : isLive
              ? 'On, taking real payments.'
              : 'On in test mode. No real money is taken.'}
          {online && !status.razorpay.hasWebhookSecret && (
            <span className="text-[#8C4A32]">
              {' '}
              Webhook secret missing: if a customer pays and closes the page, the order will be lost.
            </span>
          )}
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            id="rzp-key-id"
            label="Key ID *"
            required
            value={keyId}
            onChange={setKeyId}
            placeholder="rzp_test_... or rzp_live_..."
          />
          <Field
            id="rzp-key-secret"
            label="Key Secret *"
            type="password"
            autoComplete="new-password"
            value={keySecret}
            onChange={setKeySecret}
            placeholder={status.razorpay.hasKeySecret ? SAVED : ''}
          />
          <div className="sm:col-span-2">
            <Field
              id="rzp-webhook-secret"
              label="Webhook Secret"
              value={webhookSecret}
              onChange={setWebhookSecret}
              placeholder={status.razorpay.hasWebhookSecret ? SAVED : ''}
            />
            <button
              type="button"
              onClick={generateWebhookSecret}
              className="mt-1.5 text-[#8C4A32] underline underline-offset-4"
            >
              Create one for me
            </button>
          </div>
        </div>
        <ol className="list-decimal space-y-1 pl-4 text-[#6A635B]">
          <li>In Razorpay, open Account &amp; Settings → API Keys and copy the Key ID and Key Secret.</li>
          <li>
            Under Webhooks, add this URL:{' '}
            <code className="break-all text-[#1F1D1B]">{webhookUrl}</code>
          </li>
          <li>
            Use the same webhook secret in both places, and tick payment.captured, payment.failed,
            order.paid and refund.processed.
          </li>
        </ol>
        {footer(
          'razorpay',
          'Check & Save Razorpay',
          status.razorpay.savedInAdmin,
          'Remove the Razorpay keys saved here?'
        )}
      </form>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          save('email', mail, 'Test email sent to your admin login email. Order emails are on.');
        }}
        className="border border-[#E5E0D8] bg-[#FAF8F5] p-6 space-y-4"
      >
        <h3 className="font-editorial text-xl text-[#1F1D1B]">Order Emails</h3>
        <p className="text-[#1F1D1B]">
          {emailOn ? 'On.' : 'Off. Customers get no order emails.'} New-order alerts go to the Support
          Email in Store Profile.
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            id="smtp-host"
            label="Mail Server *"
            required
            value={mail.host}
            onChange={(host) => setMail({ ...mail, host })}
            placeholder="smtp.gmail.com"
          />
          <Field
            id="smtp-port"
            label="Port *"
            required
            inputMode="numeric"
            value={mail.port}
            onChange={(port) => setMail({ ...mail, port })}
          />
          <Field
            id="smtp-user"
            label="Username"
            value={mail.user}
            onChange={(user) => setMail({ ...mail, user })}
            placeholder="Usually your email address"
          />
          <Field
            id="smtp-pass"
            label="Password"
            type="password"
            autoComplete="new-password"
            value={mail.pass}
            onChange={(pass) => setMail({ ...mail, pass })}
            placeholder={status.email.hasPassword ? SAVED : ''}
          />
          <Field
            id="smtp-from"
            label="Send From"
            type="email"
            value={mail.from}
            onChange={(from) => setMail({ ...mail, from })}
            placeholder="Blank uses the username"
          />
        </div>
        <p className="text-[#6A635B]">
          For Gmail, use smtp.gmail.com, port 587, and an App Password from your Google Account, not
          your normal password.
        </p>
        {footer(
          'email',
          'Send Test Email & Save',
          status.email.savedInAdmin,
          'Remove the email account saved here?'
        )}
      </form>
    </div>
  );
}
