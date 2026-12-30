'use client';

import React, { useState } from 'react';
import { formatDateTime, formatINR } from '@/lib/format';

interface TrackedOrder {
  orderNumber: string;
  createdAt: string;
  status: string;
  paymentStatus: string;
  total: number;
  items: Array<{ title: string; colorName: string; size: string; quantity: number }>;
  courierName: string;
  awbNumber: string;
  trackingUrl: string;
  history: Array<{ status: string; timestamp: string }>;
}

const FIELD_CLASS =
  'w-full border border-[#E5E0D8] bg-[#FAF8F5] px-3 py-2 focus:border-[#8C4A32] focus:outline-none';
const LABEL_CLASS = 'block text-[12px] uppercase tracking-[0.12em] text-[#6A635B] mb-1';

export function TrackOrderForm({ currencySymbol }: { currencySymbol: string }) {
  const [orderNumber, setOrderNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [order, setOrder] = useState<TrackedOrder | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setOrder(null);
    setLoading(true);
    try {
      const res = await fetch('/api/store/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderNumber, phone }),
      });
      const data = await res.json();
      if (res.ok) setOrder(data.order as TrackedOrder);
      else setError(data.error || 'Unable to check this order.');
    } catch {
      setError('Unable to check this order right now.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSubmit}
        className="border border-[#E5E0D8] bg-[#F2EEE8]/60 p-6 space-y-4 text-xs"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="track-order-number" className={LABEL_CLASS}>
              Order Number *
            </label>
            <input
              id="track-order-number"
              type="text"
              required
              maxLength={40}
              value={orderNumber}
              onChange={(e) => setOrderNumber(e.target.value)}
              placeholder="KS-2026-1001"
              className={FIELD_CLASS}
            />
          </div>
          <div>
            <label htmlFor="track-phone" className={LABEL_CLASS}>
              Mobile Number *
            </label>
            <input
              id="track-phone"
              type="tel"
              required
              maxLength={20}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Number used at checkout"
              className={FIELD_CLASS}
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="text-xs text-[#8C4A32]">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading}
          className="rounded-[2px] bg-[#8C4A32] px-6 py-3 text-xs uppercase tracking-[0.16em] text-[#FAF8F5] hover:bg-[#723A26] disabled:opacity-50"
        >
          {loading ? 'Checking...' : 'Track Order'}
        </button>
      </form>

      {order && (
        <div aria-live="polite" className="border border-[#E5E0D8] p-6 text-xs text-[#6A635B]">
          <p className="font-editorial text-2xl text-[#1F1D1B]">
            {order.orderNumber}: {order.status}
          </p>
          <p className="mt-2">
            Placed {formatDateTime(order.createdAt)} · {formatINR(order.total, currencySymbol)} ·{' '}
            {order.paymentStatus}
          </p>

          <ul className="mt-4 space-y-1 text-[#1F1D1B]">
            {order.items.map((item, idx) => (
              <li key={idx}>
                {item.title} · {item.colorName} · Size {item.size} · Qty {item.quantity}
              </li>
            ))}
          </ul>

          {(order.courierName || order.awbNumber || order.trackingUrl) && (
            <p className="mt-4">
              {[order.courierName, order.awbNumber].filter(Boolean).join(' · ')}{' '}
              {order.trackingUrl && (
                <a
                  href={order.trackingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#8C4A32] underline underline-offset-4"
                >
                  Track with courier
                </a>
              )}
            </p>
          )}

          <ol className="mt-4 space-y-1 border-t border-[#E5E0D8] pt-4">
            {order.history.map((event, idx) => (
              <li key={idx}>
                <span className="text-[#1F1D1B]">{event.status}</span> ·{' '}
                {formatDateTime(event.timestamp)}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
