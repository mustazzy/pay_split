# PaySplit

**Live deployment:** https://paysplit-ten.vercel.app

PaySplit automatically splits a confirmed salary into savings wallets and beneficiary transfers using rules a user defines. Every movement is recorded in a double-entry ledger, and the split is idempotent per salary payment.

- **Live app:** https://paysplit-ten.vercel.app — customer sign-in at `/sign-in`, admin console at `/admin/sign-in`
- **Demo video (4:45):** [`video/paysplit-demo.mp4`](video/paysplit-demo.mp4) — embedded below
- **Tool-choice writeup:** [`TOOL_CHOICES.md`](TOOL_CHOICES.md)
- **Setup and run:** [Prerequisites](#prerequisites) · [Setup](#setup) · [Database](#database) · [Run the app](#run-the-app)
- **Approach:** [Architecture overview](#architecture-overview) · [Approach and trade-offs](#approach-and-trade-offs)

## Demo video

https://github.com/user-attachments/assets/58b3d453-17d8-46c4-a31c-b2bbbca2d838

4:45 narrated walkthrough recorded against the live deployment. It covers sign-in and the dashboard, wallets, beneficiaries, split rules, Run Now, split history, transactions, mobile, the admin console and a test pay-in, and the architecture and security model. The scene list and narration script are in [`DEMO_VIDEO_SCRIPT.md`](DEMO_VIDEO_SCRIPT.md); a copy of the MP4 is in [`video/paysplit-demo.mp4`](video/paysplit-demo.mp4).

Built with Next.js (App Router) + TypeScript + Tailwind CSS + shadcn/Base UI, PostgreSQL + Drizzle ORM, Better Auth, HePaid test mode, ZeptoMail SMTP, and Dojah KYC.

## What it does

- **Account and security** — email + password sign-up, email verification, password reset, sessions, rate limits. Admin auth is separated from customer auth and every admin action is audited.
- **Onboarding and KYC** — profile (country, phone), Nigerian BVN/NIN + liveness via Dojah sandbox, verification gate enforced on the backend.
- **Salary account** — dedicated virtual collection account (HePaid), expected salary date, salary credit webhook.
- **Wallets and beneficiaries** — categorised savings wallets with optional targets; beneficiaries with bank account name lookup.
- **Split rules** — one rule per Wallet or Beneficiary, fixed amount or percentage of the original confirmed salary, priority ordered.
- **Splits** — automatic on a confirmed salary credit and manual (Run Now). Rules are skipped (never partially fulfilled) when funds are short; remainder stays in the salary account.
- **Ledger and records** — double-entry ledger with immutable entries and reversal support, transactions list/detail, PDF receipts, CSV/PDF statements.
- **Admin** — overview totals, users, eligibility for pay-in, salary transactions, destinations and rules, test pay-in flow, runs history, settings.
- **Notifications** — transactional email (ZeptoMail) with per-user preferences.

## Architecture overview

```text
Next.js App Router (Vercel)
 ├─ Customer pages: /dashboard /wallets /beneficiaries /split /transactions /settings
 ├─ Admin pages:    /admin /admin/users /admin/transactions /admin/payin /admin/runs /admin/settings
 ├─ API:            /api/v1/* (session + ownership), /api/v1/admin/* (admin role only)
 ├─ Webhooks:       /api/webhooks/hepaid (HMAC verified), /api/webhooks/kyc
 └─ Cron:           /api/cron/jobs, /api/cron/reconcile (CRON_SECRET protected)
        │
        ├── PostgreSQL (Supabase in production, embedded Postgres locally)
        ├── HePaid test API (virtual accounts, transfers, banks, account lookup)
        ├── Dojah sandbox (BVN/NIN verification + liveness)
        └── ZeptoMail SMTP (transactional email)
```

Key business rules:

- Money is stored as integer minor units (kobo); no floats for money.
- The ledger is the source of truth. Every movement posts balanced debit + credit entries.
- A salary payment reference maps to at most one split execution. A transfer has a unique idempotency reference; retries reconcile before re-sending.
- A rule is skipped when the full amount is unavailable; never partially allocated.
- One rule per Wallet or Beneficiary is enforced by a database unique constraint.
- KYC is enforced on the backend for disbursement, spendable salary funds, wallet-to-salary moves, and beneficiary transfers.

See [`PLAN.md`](PLAN.md) for the full design (schema, split algorithm, state machines, idempotency keys), [`DESIGN.md`](DESIGN.md) for the design system, and [`DOD.md`](DOD.md) for the PRD §15 Definition-of-Done walkthrough.

## Prerequisites

- Node.js 20+
- npm
- No Docker or local PostgreSQL install needed: the repo uses an npm-managed embedded PostgreSQL for development and tests.

## Setup

```bash
cp .env.example .env   # fill in the values below
npm install
```

Required environment variables (see [`.env.example`](.env.example)):

| Group | Variables |
|---|---|
| App | `APP_URL`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET` |
| Database | `DATABASE_URL`, `DIRECT_DATABASE_URL` |
| Payments (HePaid) | `HEPAID_SECRET_KEY`, `HEPAID_API_BASE_URL`, `HEPAID_WEBHOOK_SECRET` |
| Salary-account fallback (Paystack, optional) | `PAYSTACK_SECRET_KEY`, `PAYSTACK_API_BASE_URL` |
| Email (ZeptoMail) | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` |
| KYC (Dojah) | `KYC_PROVIDER`, `KYC_API_BASE_URL`, `KYC_API_KEY`, `KYC_APP_ID` (optional `KYC_WEBHOOK_SECRET`) |
| Security | `ENCRYPTION_KEY` (32-byte base64 or 64 hex), `CRON_SECRET` |
| Admin seed | `ADMIN_SEED_EMAIL`, `ADMIN_SEED_PASSWORD`, `ADMIN_SEED_FIRST_NAME`, `ADMIN_SEED_LAST_NAME`, `ADMIN_SEED_PHONE` |
| Flags | `WALLET_TO_SALARY_ENABLED`, `RUN_LIVE_TESTS` |

Secrets belong in `.env` only. Never commit `.env`, and never print keys in logs.

## Database

Local development uses an embedded PostgreSQL on `127.0.0.1:54329` (database `paysplit`):

```bash
npm run db:start      # start the local database
npm run db:migrate    # apply SQL migrations from drizzle/
npm run db:seed       # create/update the admin user + platform ledger accounts
npm run db:seed:demo  # optional: create an approved demo customer with wallets, beneficiaries and rules
```

For production, point `DATABASE_URL` (and `DIRECT_DATABASE_URL` for migrations) at your hosted PostgreSQL and run:

```bash
npm run db:migrate
npm run db:seed
```

## Run the app

```bash
npm run dev
```

- App: http://localhost:3000
- Customer sign-in: http://localhost:3000/sign-in
- Admin sign-in: http://localhost:3000/admin/sign-in

**Test accounts**

- Admin: the values you put in `ADMIN_SEED_EMAIL` / `ADMIN_SEED_PASSWORD` and run through `npm run db:seed`.
- Demo customer (after `npm run db:seed:demo`): `demo@paysplit.test` / `DemoPass123!` by default (override with `DEMO_CUSTOMER_EMAIL` / `DEMO_CUSTOMER_PASSWORD`).

## Tests and checks

```bash
npm run test        # Vitest unit + integration tests (embedded Postgres)
npm run test:e2e    # Playwright customer + admin journeys (starts its own e2e server)
npm run typecheck
npm run lint
npm run build
```

The Playwright run starts an isolated e2e server with embedded Postgres, a HePaid mock and an SMTP capture service, so it does not touch your development database.

A live smoke test against the deployed URL is available in [`scripts/live-smoke.mjs`](scripts/live-smoke.mjs):

```bash
node scripts/live-smoke.mjs   # defaults to https://paysplit-ten.vercel.app
```

## Project layout

```text
app/                Next.js routes (customer, admin, API, webhooks, cron)
components/         UI components (app shell, forms, split breakdown, ui primitives)
lib/                Domain logic
  auth/             session + ownership guards
  db/               Drizzle schema, client, migrations, seeds
  ledger/           double-entry posting and balances
  splits/           split planner + execution engine
  transfers/        beneficiary transfer service, reconcile, reversals
  wallets/          wallet services
  beneficiaries/    beneficiary services
  split-rules/      rule validation and planning
  salary-accounts/  HePaid virtual accounts
  salary-payments/  salary credit confirmation
  kyc/              Dojah adapter + stub
  mailer/           ZeptoMail notifications
  admin/            admin overview, users, transactions, pay-in, runs
drizzle/            SQL migrations
scripts/            local DB, migrate, seed, e2e server
tests/              Vitest suites
e2e/                Playwright journeys
```

## API overview

Customer API (session-authenticated, ownership checked):

- `/api/v1/auth/*`, `/api/v1/onboarding/*`, `/api/v1/kyc/*`, `/api/v1/profile`
- `/api/v1/salary-account`, `/api/v1/wallets`, `/api/v1/beneficiaries`
- `/api/v1/split-rules`, `/api/v1/splits`, `/api/v1/transfers`
- `/api/v1/transactions`, `/api/v1/statements`, `/api/v1/dashboard`

Admin API (admin role only):

- `/api/v1/admin/auth/*`, `/api/v1/admin/profile`
- `/api/v1/admin/overview`, `/api/v1/admin/users`
- `/api/v1/admin/transactions`, `/api/v1/admin/payin`, `/api/v1/admin/payins`, `/api/v1/admin/runs`

Webhooks and cron:

- `POST /api/webhooks/hepaid` (HMAC-SHA256 verified, idempotent event storage)
- `POST /api/webhooks/kyc`
- `GET /api/cron/jobs` and `GET /api/cron/reconcile` (protected by `CRON_SECRET`)

## Approach and trade-offs

- **Small, correct slice.** The build prioritises ledger integrity, idempotency and a complete customer + admin flow over breadth.
- **One deployable.** Next.js serves the customer app, admin app, APIs, webhooks and cron routes, keeping deployment simple on Vercel.
- **DB-backed jobs.** Webhooks verify and store the event, return quickly, then process via `after()`/cron. No external queue is needed.
- **Provider adapters.** HePaid, Dojah and ZeptoMail are behind thin adapters; tests stub the provider client, while the real sandbox paths are wired for live use.
- **HePaid test pay-in.** HePaid's test API does not document a way to simulate an incoming virtual-account credit, so the admin pay-in records a clearly labelled test salary credit (`admin_runs.is_test = true`) through the same salary-credit and split pipeline. Real gateway credits are still received through webhook + reconcile.
- **No success-metrics instrumentation.** Documented as an accepted gap in `DOD.md`; audit logs, admin runs and reconciliation results are the operational signals.

## Deployment

Target: Vercel free tier + Supabase Postgres. Set all environment variables in the host dashboard (never commit them), run `npm run db:migrate` and `npm run db:seed` against the production database, register the public HTTPS webhook URL with HePaid, and configure a Vercel cron for `/api/cron/reconcile`.

## Known gaps

See [DOD.md](DOD.md) for the full list. The main ones are the HePaid test pay-in workaround and the intentionally omitted success-metrics instrumentation.
