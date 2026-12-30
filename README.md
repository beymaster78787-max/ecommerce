# Kala Studio — Editorial Dress Storefront & Full-Control Studio CMS

A mobile-first dress e-commerce storefront and login-protected `/admin` dashboard built with Next.js (App Router), TypeScript, Tailwind CSS, Razorpay Payment Gateway (HMAC-SHA256 verified), and a central JSON database (`data/kala-db.json`).

## Quick Start

```powershell
cd kala-studio
npm run dev
```

- **Storefront**: http://localhost:3000
- **Admin Dashboard**: http://localhost:3000/admin

## Security & Payment Configuration (`.env.local`)

Razorpay keys and the email account can be entered in `/admin` → Payments & Email. They are stored encrypted with `ADMIN_SESSION_SECRET` and win over the values below. Everything else lives server-side in `.env.local` (excluded from Git via `.gitignore`):

- `ADMIN_EMAIL` — Admin login email
- `ADMIN_PASSWORD_HASH` — Salted `scrypt` password hash (`salt:derivedKeyHex`, verified with `crypto.timingSafeEqual`)
- `ADMIN_SESSION_SECRET` — 384-bit HMAC-SHA256 session & payment-quote signing secret
- `RAZORPAY_KEY_ID` — Razorpay Public Key ID (`rzp_test_...` or `rzp_live_...`)
- `RAZORPAY_KEY_SECRET` — Razorpay Secret Key (server-only, verifies payment signatures)
- `RAZORPAY_WEBHOOK_SECRET` — Razorpay Webhook Secret for `/api/store/payment/webhook` (required: creates the order when a customer pays but closes the browser)
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` — SMTP account for order confirmation and dispatch emails (no emails are sent when empty)
- `KALA_DATA_DIR` — Folder for orders, admin login and uploads. On a host this must be on a permanent disk (default: `data/` and `public/images/uploads/`)

## Hosting

`render.yaml` sets the store up on Render with a permanent disk. The store keeps its data in files, so run one instance only, and never on a host that erases files between restarts.

If you lose your phone and your backup codes, delete `admin-two-step.json` from the data folder to turn two-step login off.
