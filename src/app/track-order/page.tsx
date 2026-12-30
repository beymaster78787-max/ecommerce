import React from 'react';
import { getDb } from '@/lib/db';
import { StoreHeader } from '@/components/store/StoreHeader';
import { StoreFooter } from '@/components/store/StoreFooter';
import { TrackOrderForm } from '@/components/store/TrackOrderForm';

export const dynamic = 'force-dynamic';

export default async function TrackOrderPage() {
  const { settings, products } = await getDb();
  const activeProducts = products.filter((p) => p.active);

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F5]">
      <StoreHeader settings={settings} products={activeProducts} />

      <main className="flex-1 mx-auto max-w-4xl w-full px-4 py-16 sm:px-6 lg:px-10">
        <p className="text-[12px] uppercase tracking-[0.2em] text-[#8C4A32]">Your Order</p>
        <h1 className="mt-3 font-editorial text-4xl font-normal text-[#1F1D1B] sm:text-5xl">
          Track your order.
        </h1>
        <p className="mt-4 text-sm leading-relaxed text-[#6A635B]">
          Enter your order number and the mobile number you used at checkout.
        </p>

        <div className="mt-10">
          <TrackOrderForm currencySymbol={settings.currencySymbol} />
        </div>
      </main>

      <StoreFooter settings={settings} />
    </div>
  );
}
