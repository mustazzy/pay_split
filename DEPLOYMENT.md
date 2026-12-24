# PaySplit — Deployment Runbook (Vercel + Supabase)

Production target: **Vercel free tier** (Next.js) + **Supabase Postgres free tier**.
Nothing secret is committed; every value below goes into the Vercel dashboard or your local `.env` (git-ignored).

## 1. Provision the database (Supabase)

1. Create a free Supabase project.
2. Copy two connection strings from **Project Settings → Database**:
   - `DATABASE_URL` — the pooled connection (port 6543, `?pgbouncer=true` if offered) for the app runtime.
   - `DIRECT_DATABASE_URL` — the direct connection (port 5432) for migrations.
3. From this repo, run migrations and seeds against the production database:

   > **Supabase pooler note:** on the free tier, use the **session pooler** (port 5432, host `aws-1-eu-west-1.pooler.supabase.com`, user `postgres.<project-ref>`) for `DATABASE_URL`. The transaction pooler (6543) stalled on the app's concurrent dashboard queries, and the session pooler has a 15-client limit, so the app opens at most 2 connections per instance (`lib/db/index.ts`) and Vercel functions are pinned to `dub1` (Dublin) next to the database in `vercel.json`.

```bash
DATABASE_URL="<pooled-url>" DIRECT_DATABASE_URL="<direct-url>" npm run db:migrate
DATABASE_URL="<pooled-url>" DIRECT_DATABASE_URL="<direct-url>" npm run db:seed
```

`db:seed` needs `ADMIN_SEED_*` in the environment. Optionally run `npm run db:seed:demo` for a demo customer (override `DEMO_CUSTOMER_*`).

## 2. Deploy to Vercel

1. Authenticate: `npx vercel@latest login` (or provide a `VERCEL_TOKEN` in CI).
2. From the repo root:

```bash
npx vercel@latest link        # select the project / team
npx vercel@latest deploy      # preview
npx vercel@latest deploy --prod
```

Or connect the Git repo in the Vercel dashboard so pushes deploy automatically.

3. Add every variable from [`.env.example`](.env.example) in **Vercel → Project → Settings → Environment Variables** for Production (and Preview if desired). Set `APP_URL` and `BETTER_AUTH_URL` to the deployed HTTPS URL (e.g. `https://paysplit.vercel.app`).

## 3. HePaid webhook + cron

1. In the HePaid test console, register the webhook URL:

   ```text
   https://<your-domain>/api/webhooks/hepaid
   ```

   Subscribe to the salary-credit event (`virtual_account.credited`) and the transfer events. Set `HEPAID_WEBHOOK_SECRET` in Vercel to the signing secret.
2. Cron routes are configured in [`vercel.json`](vercel.json):
   - `/api/cron/jobs` — daily on the free plan (websocket/queue fallback; webhooks also process via `after()`).
   - `/api/cron/reconcile` — daily on the free plan.
   Vercel sends `Authorization: Bearer $CRON_SECRET` automatically when `CRON_SECRET` is set in the project environment.

## 4. Smoke test the live deployment

1. Open the live URL → register a customer → verify email → complete profile and KYC (Dojah sandbox) → create salary account.
2. Create a wallet, a beneficiary, and a split rule; activate it.
3. Sign in to `/admin/sign-in`, find the eligible user, and run a test pay-in.
4. Confirm the split result, split history, transaction detail, receipt and statements.
5. Check Vercel logs for errors and ensure no secrets appear in logs.

## 5. Post-deploy checks

- `GET /api/health` returns `{ "status": "ok" }`.
- Security headers are present (nosniff, DENY framing, CSP, HSTS) — `tests/security-hardening.test.ts` checks the config; confirm on the live response headers.
- The deployed cron routes reject unauthenticated requests (401).

## Environment checklist

Copy from `.env.example`:

- App: `APP_URL`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`
- Database: `DATABASE_URL`, `DIRECT_DATABASE_URL`
- Payments: `HEPAID_SECRET_KEY`, `HEPAID_API_BASE_URL`, `HEPAID_WEBHOOK_SECRET`
- Email: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`
- KYC: `KYC_PROVIDER`, `KYC_API_BASE_URL`, `KYC_API_KEY`, `KYC_APP_ID`, optional `KYC_WEBHOOK_SECRET`
- Security: `ENCRYPTION_KEY`, `CRON_SECRET`
- Admin seed: `ADMIN_SEED_EMAIL`, `ADMIN_SEED_PASSWORD`, `ADMIN_SEED_FIRST_NAME`, `ADMIN_SEED_LAST_NAME`, `ADMIN_SEED_PHONE`
- Flags: `WALLET_TO_SALARY_ENABLED`, `RUN_LIVE_TESTS`
