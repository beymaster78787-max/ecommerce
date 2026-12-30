import React from 'react';
import { getDb } from '@/lib/db';
import { StoreHeader } from '@/components/store/StoreHeader';
import { StoreFooter } from '@/components/store/StoreFooter';
import { formatINR } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function TermsPage() {
  const { settings, products } = await getDb();
  const activeProducts = products.filter((p) => p.active);
  const rules = settings.shippingAndPayments;
  const sections = [
    {
      heading: "Products and prices",
      body: "Prices are in Indian rupees and include taxes. Colours can look slightly different on screen, and handwoven cloth has small natural variations.",
    },
    {
      heading: "Orders",
      body: "Each piece is made in small batches and depends on stock. If we cannot fulfil an order you have paid for, we will contact you and refund you.",
    },
    {
      heading: "Payment",
      body: `You can pay with the options shown at checkout. Cash on Delivery, where offered, has a handling fee of ${formatINR(rules.codFee, settings.currencySymbol)}, and the full amount is due on delivery.`,
    },
    {
      heading: "Delivery",
      body: "Delivery dates are estimates. See our Shipping & Returns page for current timelines and fees.",
    },
    {
      heading: "Exchanges and returns",
      body: `You can request a size exchange or return within ${rules.exchangeWindowDays} days of delivery, with original tags intact. See our Shipping & Returns page to make a request.`,
    },
    {
      heading: "Your information",
      body: "Please give a correct address and phone number so the courier can reach you. Our Privacy page explains how we use your information.",
    },
    {
      heading: "Governing law",
      body: "These terms are governed by the laws of India.",
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F5]">
      <StoreHeader settings={settings} products={activeProducts} />

      <main className="flex-1 mx-auto max-w-4xl w-full px-4 py-16 sm:px-6 lg:px-10">
        <p className="text-[12px] uppercase tracking-[0.2em] text-[#8C4A32]">Terms</p>
        <h1 className="mt-3 font-editorial text-4xl font-normal text-[#1F1D1B] sm:text-5xl">
          Terms of sale.
        </h1>
        <p className="mt-4 text-sm leading-relaxed text-[#6A635B]">
          These terms apply when you order from {settings.storeName}.
        </p>

        <div className="mt-10 divide-y divide-[#E5E0D8] border-y border-[#E5E0D8]">
          {sections.map((sec) => (
            <div key={sec.heading} className="py-7">
              <h2 className="font-editorial text-2xl text-[#1F1D1B]">{sec.heading}</h2>
              <p className="mt-2 text-xs sm:text-sm leading-relaxed text-[#6A635B]">{sec.body}</p>
            </div>
          ))}
        </div>
      </main>

      <StoreFooter settings={settings} />
    </div>
  );
}
