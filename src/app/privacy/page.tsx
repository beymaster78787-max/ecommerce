import React from 'react';
import { getDb } from '@/lib/db';
import { StoreHeader } from '@/components/store/StoreHeader';
import { StoreFooter } from '@/components/store/StoreFooter';

export const dynamic = 'force-dynamic';

export default async function PrivacyPage() {
  const { settings, products } = await getDb();
  const activeProducts = products.filter((p) => p.active);
  const sections = [
    {
      heading: "What we collect",
      body: "When you order, we collect your name, mobile number, email, delivery address and order details. When you message us or request an exchange, we keep what you send.",
    },
    {
      heading: "How we use it",
      body: "We use it to deliver your order, take payment, send order updates, handle exchanges and returns, and answer your questions.",
    },
    {
      heading: "Payments",
      body: "Online payments are processed by Razorpay. Your card, UPI and bank details go to Razorpay and are not stored by us. We keep only the payment reference and status.",
    },
    {
      heading: "Who we share it with",
      body: "We share your name, phone number and address with the courier delivering your order, and payment details with Razorpay when you pay online. We do not sell your information.",
    },
    {
      heading: "Browser storage",
      body: "Your shopping bag is saved in your own browser so it is there when you come back. Page fonts are loaded from Google, which receives your IP address when they load.",
    },
    {
      heading: "Your choices",
      body: "Use our Contact page to ask for a copy of your information, correct it, or ask us to delete it. We may need to keep some order records where the law requires it.",
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F5]">
      <StoreHeader settings={settings} products={activeProducts} />

      <main className="flex-1 mx-auto max-w-4xl w-full px-4 py-16 sm:px-6 lg:px-10">
        <p className="text-[12px] uppercase tracking-[0.2em] text-[#8C4A32]">Privacy</p>
        <h1 className="mt-3 font-editorial text-4xl font-normal text-[#1F1D1B] sm:text-5xl">
          Privacy policy.
        </h1>
        <p className="mt-4 text-sm leading-relaxed text-[#6A635B]">
          How {settings.storeName} uses the information you share with us.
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
