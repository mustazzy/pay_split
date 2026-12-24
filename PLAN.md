# PaySplit — Build Plan

Version 1.0 · 2026-12-21
Sources: `Copy of PaySplit PRD.docx` (v1.2), `Copy of PaySplit_Role_FullStackMustBeGitignored.docx`, `TODO.md`, HePaid developer docs (`https://hepaid-docs.tobee.dev`), Figma `https://www.figma.com/design/lvhOGOmnrBQYJDRNdbIP9D/PaySplit?node-id=1-8`.

> Secrets live in `.env` only. This document contains variable names and public test-mode URLs, never keys.

---

## 1. Stack and reasons

| Layer | Choice | Why |
|---|---|---|
| Web app | **Next.js (App Router) + TypeScript + Tailwind CSS + shadcn/ui** | One deployable serves the customer app, admin app, API route handlers and webhooks. App Router gives server components for fast data pages and route handlers for the HePaid webhook raw body. shadcn/ui gives accessible, Figma-adaptable components. Vercel free tier hosts Next.js natively. |
| Database | **PostgreSQL** — Supabase Postgres free tier in production; local PostgreSQL for dev/tests | Relational integrity (unique constraints, FKs, checks) is required for money records. `SELECT … FOR UPDATE` row locks and advisory locks give safe concurrency. This machine has no Docker or `psql`, so local dev/test uses an embedded PostgreSQL binary via npm (`embedded-postgres`), started by `npm run db:start`; production points at `DATABASE_URL` (Supabase). |
| DB access | **Drizzle ORM + drizzle-kit SQL migrations** | Type-safe queries with plain SQL migration files committed in `drizzle/`. Migrations apply cleanly to a fresh database with `npm run db:migrate`. Postgres driver: `postgres` (postgres.js), `prepare: false` for Supabase transaction pooler compatibility. |
| Auth | **Better Auth** (email + password, email verification, password reset, sessions, rate limit) | Real auth with secure password hashing, session cookies, verification tokens, built-in rate limiting. Admin is the same auth system with `role = 'admin'` plus a separate `/admin` area and admin-only guards, so customer sessions are rejected by every admin API/page. |
| Email | **ZeptoMail SMTP** via `nodemailer` | Credentials provided in the brief. All email goes through a `notifications` table keyed by unique event key so duplicates are impossible. |
| Payments | **HePaid test mode** REST API (`https://hepaid-be-dev-14573850302.europe-west1.run.app/v1`) | Provides virtual accounts (`virtual_account.credited` webhook), banks list, account-name enquiry, transfers (`transfer.*` webhooks), balances, and signed webhooks (`HePaid-Signature: t=…,v1=HMAC-SHA256(secret, "{t}.{raw body}")`, `HePaid-Event-Id`). Every write requires `Idempotency-Key`. Amounts are integer minor units (kobo). |
| KYC | **Provider adapter** — Nigerian BVN/NIN + liveness via a free sandbox (provider chosen at T1.5; see open decisions) | PRD requires regional identity verification + liveness and a provider-authoritative status. A thin adapter isolates provider-specific calls and status mapping; the rest of the app only sees our KYC state machine. Sensitive identifiers encrypted at rest. |
| Validation | **Zod** | Shared request/response validation on every API route and form. |
| PDF/CSV | **pdf-lib** + hand-written CSV | Pure-JS PDF generation works on serverless; statements/receipts generated from ledger records. |
| Money math | Integer kobo (`bigint` / `number` where ≤ 2^53), `BigInt` for percentage math | PRD §9.2: no floats for money. One documented rounding rule (floor, §4). |
| Tests | **Vitest** (unit + integration against local Postgres, provider clients stubbed) and **Playwright** (browser flows) | Fast, real DB/constraint coverage; live HePaid sandbox smoke checks gated by `RUN_LIVE_TESTS=1`. |
| Deploy | **Vercel free tier** + Supabase free tier | Next.js native, cron for reconcile/jobs, public HTTPS webhook URL. |
| Jobs/outbox | DB-backed `jobs` table + `POST /api/webhooks/hepaid` (verify → store → return 200, process via `after()` + cron fallback) + protected `GET /api/cron/jobs` / `GET /api/cron/reconcile` (`CRON_SECRET`) | No external queue needed; works locally and on Vercel. Reconcile is idempotent and can be re-run. |

### Environment variables (names only; `.env.example` committed)

`DATABASE_URL`, `DIRECT_DATABASE_URL` (migrations), `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `APP_URL`, `HEPAID_SECRET_KEY`, `HEPAID_API_BASE_URL` (`https://hepaid-be-dev-14573850302.europe-west1.run.app/v1`), `HEPAID_WEBHOOK_SECRET`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, KYC keys (`KYC_PROVIDER`, `KYC_API_BASE_URL`, `KYC_API_KEY`, `KYC_APP_ID`/secret as needed), `ENCRYPTION_KEY` (32-byte key for AES-256-GCM), `CRON_SECRET`, `ADMIN_SEED_EMAIL`, `ADMIN_SEED_PASSWORD`, `ADMIN_SEED_FIRST_NAME`, `ADMIN_SEED_LAST_NAME`, `ADMIN_SEED_PHONE`, optional feature flags `WALLET_TO_SALARY_ENABLED`, `RUN_LIVE_TESTS`.

`NODE_ENV=test` / test helpers use `TEST_DATABASE_URL` if set, else `DATABASE_URL`.

---

## 2. System diagram (text)

```
                        ┌────────────────────────────────────────────────────────────┐
                        │                     Vercel (Next.js)                       │
 ┌──────────────┐       │                                                            │
 │ Customer web │ HTTPS │  App Router pages (server components)                      │
 │ (browser)    ├──────►│   ├─ dashboard, wallets, beneficiaries, split, tx, settings│
 └──────────────┘ cookie│   └─ onboarding (profile, KYC)                             │
                        │  Route handlers                                            │
 ┌──────────────┐       │   ├─ /api/v1/*          customer API (session + ownership)  │
 │ Admin web    ├──────►│   ├─ /api/admin/*       admin API (role=admin only)         │
 └──────────────┘       │   ├─ /api/auth/[...]    Better Auth                         │
                        │   ├─ /api/webhooks/hepaid  raw body → verify HMAC → store   │
                        │   ├─ /api/cron/jobs      CRON_SECRET-protected job runner   │
                        │   └─ /api/cron/reconcile CRON_SECRET-protected reconcile    │
                        │  Domain services                                           │
                        │   Auth · Profile/KYC gate · Ledger · Split planner/executor │
                        │   Transfers · Transactions/Receipts/Statements · Notify     │
                        │   Jobs/outbox worker (after() + cron)                       │
                        └───────┬───────────────────┬──────────────────┬──────────────┘
                                │ SQL               │ HTTPS            │ SMTP (ZeptoMail)
                                ▼                   ▼                  ▼
                    ┌───────────────────┐   ┌──────────────┐   ┌──────────────┐
                    │ PostgreSQL        │   │ HePaid test  │   │ Email inbox  │
                    │ (Supabase prod /  │   │ API + signed │   └──────────────┘
                    │ embedded local)   │   │ webhooks     │
                    │ ledger, rules,    │   └──────┬───────┘
                    │ jobs, events      │          │ webhook POST (signed)
                    └───────────────────┘          └──────────► /api/webhooks/hepaid
                                │
                                │ HTTPS (adapter)
                                ▼
                    ┌───────────────────────┐
                    │ KYC sandbox provider  │  BVN/NIN verify + liveness
                    │ (chosen at T1.5)      │  webhook/poll result
                    └───────────────────────┘
```

### Request flows

- **Salary credit:** HePaid `virtual_account.credited` → `POST /api/webhooks/hepaid`: read raw bytes, verify `HePaid-Signature` (timestamp tolerance 300 s, constant-time compare), insert `webhook_events (provider, event_id)` unique; duplicate → 200 no-op. Return 200 fast; enqueue `jobs` row (dedupe key `wh:hepaid:{eventId}`). Job verifies/reads the credit (verify endpoint / list credits), inserts `salary_payments` idempotently by provider transaction id, posts `salary_received` ledger transaction, then triggers the split executor once for that salary payment.
- **Transfer:** allocation → `transfers` row (`initiated`, deterministic ref + idempotency key) → HePaid `POST /transfers`; response or webhook updates status; failure releases hold; success posts ledger; reversal posts reversal entries.
- **Cron:** `GET /api/cron/jobs` processes pending jobs; `GET /api/cron/reconcile` queries HePaid for stuck `transfers` / `split_executions` / pending salary credits and finalises them. Both require `Authorization: Bearer $CRON_SECRET` (or `?secret=` for Vercel Cron) and are idempotent.

---

## 3. Full database schema

All money columns are `bigint` minor units (kobo). All `id` are UUID (`gen_random_uuid()`), `created_at`/`updated_at` `timestamptz`. Enum types are Postgres enums.

### 3.1 Auth (Better Auth tables, configured with these names/fields)

| Table | Key columns / constraints |
|---|---|
| `users` | `id` PK, `first_name` not null, `last_name` not null, `name` not null, `email` citext/text unique not null, `email_verified` bool default false, `image`, `role` enum(`customer`,`admin`) default `customer`, timestamps. Better Auth additional field `role`, `firstName`, `lastName`. |
| `sessions` | `id` PK, `user_id` FK users cascade, `token` unique not null, `expires_at`, `ip_address`, `user_agent`, timestamps. Index `user_id`. |
| `auth_accounts` | `id` PK, `user_id` FK, `account_id`, `provider_id`, `password` (scrypt hash), tokens/scope/expiry, timestamps. Unique(`provider_id`,`account_id`). |
| `verifications` | `id` PK, `identifier`, `value`, `expires_at`, timestamps. Used for email verification + password reset tokens. |
| `rate_limits` | `key`, `count`, `last_request` (Better Auth DB rate-limit storage) — covers auth/verification/resend throttling. |

Admin is **not** a separate credential store: admins are `users` rows with `role='admin'` created by the seed. `/admin` pages and `/api/admin/*` guard on `role='admin'`; customer sessions get 403/redirect. Every admin mutation writes `audit_logs`.

### 3.2 Profile, KYC, salary account

| Table | Key columns / constraints |
|---|---|
| `user_profiles` | `user_id` PK FK users, `country_code` char(2), `phone` text, `phone_e164` text, `expected_salary_day` smallint check 1–31, `kyc_status` enum(`not_started`,`in_progress`,`pending_review`,`action_required`,`approved`,`rejected`,`reverification_required`) default `not_started`, notification prefs booleans (`notify_salary_received`, `notify_split_summary`, `notify_receipts` default true), timestamps. |
| `kyc_verifications` | `id` PK, `user_id` FK, `provider`, `provider_reference` unique nullable, `id_type` enum(`bvn`,`nin`,`international`), `id_last4` char(4), `encrypted_identifier` text (AES-256-GCM: iv:tag:ciphertext), `status` kyc_status enum, `liveness_status` enum(`not_started`,`pending`,`passed`,`failed`,`action_required`) default `not_started`, `action_reason` text, `provider_payload` jsonb (sanitized, no raw identifiers), `attempt_no` int default 1, `submitted_at`, `approved_at`, `failure_reason`, timestamps. Index (`user_id`,`created_at` desc). |
| `salary_accounts` | `id` PK, `user_id` FK **unique**, `provider` default `hepaid`, `provider_account_id` unique, `provider_reference` unique, `currency` char(3) default `NGN`, `bank_code`, `bank_name`, `account_number`, `account_name`, `status` enum(`pending`,`active`,`failed`,`deallocated`), `failure_reason`, `metadata` jsonb, `provisioned_at`, timestamps. |

### 3.3 Destinations and rules

| Table | Key columns / constraints |
|---|---|
| `wallets` | `id` PK, `user_id` FK, `name` text not null, `category` enum(`savings`,`emergency`,`rent`,`bills`,`education`,`travel`,`investment`,`other`), `target_amount_minor` bigint nullable check > 0, `description` text, `currency` default `NGN`, `deleted_at` timestamptz nullable (soft delete), timestamps. Index (`user_id`) where `deleted_at is null`. |
| `beneficiaries` | `id` PK, `user_id` FK, `name` not null, `category` enum(`family`,`personal`,`rent`,`utilities`,`education`,`bills`,`other`), `bank_code` not null, `bank_name` not null, `account_number_masked` text not null, `account_number_encrypted` text not null, `account_name` text, `narration` text, `resolved_at` timestamptz, `deleted_at` timestamptz nullable, timestamps. Index (`user_id`) where `deleted_at is null`. |
| `split_rules` | `id` PK, `user_id` FK, `name` not null, `destination_type` enum(`wallet`,`beneficiary`), `wallet_id` FK wallets nullable, `beneficiary_id` FK beneficiaries nullable, `method` enum(`fixed`,`percentage`), `value` bigint not null, `priority` smallint not null check 1–10, `status` enum(`draft`,`active`,`paused`) default `draft`, `deleted_at` timestamptz nullable, `activated_at`, timestamps. Check exactly one destination id matches `destination_type`. **Unique partial index** `(wallet_id) WHERE wallet_id IS NOT NULL AND deleted_at IS NULL` and `(beneficiary_id) WHERE beneficiary_id IS NOT NULL AND deleted_at IS NULL` → one live rule per destination. Check `value > 0`. For `fixed`, `value` = kobo (≥1). For `percentage`, `value` = basis points (100 = 1%, 10000 = 100%, range 1..10000). Index (`user_id`,`priority`,`created_at`) where `deleted_at is null`. |

### 3.4 Salary payments, executions, allocations

| Table | Key columns / constraints |
|---|---|
| `salary_payments` | `id` PK, `user_id` FK, `salary_account_id` FK, `provider` default `hepaid`, `provider_transaction_id` not null, `provider_reference` not null, `amount_minor` bigint check > 0, `fee_minor` bigint default 0, `currency`, `status` enum(`pending`,`confirmed`,`failed`,`reversed`), `sender` jsonb (name, bank_code, masked account number only), `paid_at`, `confirmed_at`, timestamps. **Unique** (`provider`,`provider_transaction_id`), unique (`provider`,`provider_reference`). Index (`user_id`,`confirmed_at` desc). |
| `split_executions` | `id` PK, `user_id` FK, `salary_payment_id` FK nullable, `admin_run_id` FK nullable, `trigger` enum(`automatic`,`manual`,`admin`), `reference` unique not null, `idempotency_key` unique nullable, `currency`, `source_amount_minor` bigint not null (salary amount for automatic/admin; available pool for manual), `allocated_wallet_minor` bigint default 0, `allocated_beneficiary_minor` bigint default 0, `skipped_minor` bigint default 0, `pending_minor` bigint default 0, `remainder_minor` bigint default 0, `status` enum(`pending`,`processing`,`successful`,`partially_completed`,`failed`), `failure_reason`, `created_at`, `completed_at`. **Unique partial index** `(salary_payment_id) WHERE salary_payment_id IS NOT NULL AND trigger IN ('automatic','admin')` → at most one auto/admin execution per salary payment. Index (`user_id`,`created_at` desc). |
| `split_allocations` | `id` PK, `execution_id` FK cascade, `rule_id` FK split_rules (soft-deleted, never hard-deleted), `idempotency_ref` unique not null, snapshots: `rule_name`, `destination_type`, `destination_id`, `destination_name`, `method`, `value`, `priority`; `requested_minor` bigint, `available_before_minor` bigint, `allocated_minor` bigint default 0, `status` enum(`pending`,`processing`,`succeeded`,`failed`,`skipped`,`reversed`), `skip_reason` text (`insufficient_funds`, `zero_amount`, `not_eligible`), `reason` text, `ledger_transaction_id` FK nullable, `transfer_id` FK nullable, `created_at`, `updated_at`. **Unique** (`execution_id`,`rule_id`). |

### 3.5 Ledger

| Table | Key columns / constraints |
|---|---|
| `ledger_accounts` | `id` PK, `code` unique not null (e.g. `platform_cash`, `user_salary:{userId}`, `user_wallet:{walletId}`, `platform_fees`, `fee_expense`, `rounding_residual`), `name`, `type` enum(`asset`,`liability`,`income`,`expense`,`equity`), `normal_balance` enum(`debit`,`credit`), `owner_type` enum(`platform`,`user`,`wallet`), `owner_id` uuid nullable, `currency` default `NGN`, `created_at`. |
| `ledger_transactions` | `id` PK, `reference` unique not null, `idempotency_key` unique nullable, `type` enum(`salary_received`,`wallet_allocation`,`beneficiary_transfer`,`wallet_to_salary`,`fee`,`reversal`,`refund`), `status` enum(`pending`,`processing`,`succeeded`,`failed`,`reversed`), `user_id` FK, `amount_minor` bigint check >= 0, `currency`, `description`, `salary_payment_id` FK nullable, `split_execution_id` FK nullable, `split_allocation_id` FK nullable, `transfer_id` FK nullable, `reverses_transaction_id` FK ledger_transactions nullable, `metadata` jsonb, `created_at`, `posted_at`, `reversed_at`, `updated_at`, `completed_at`. **Unique partial index** on `reverses_transaction_id` where not null (one reversal per original); **unique** (`type`,`idempotency_key`) where not null. Index (`user_id`,`created_at` desc), (`type`,`status`). |
| `ledger_entries` | `id` PK, `transaction_id` FK cascade, `account_id` FK, `direction` enum(`debit`,`credit`), `amount_minor` bigint check > 0, `created_at`. Index (`account_id`), (`transaction_id`). **Invariant:** every transaction has ≥2 entries and `sum(debit) = sum(credit)`, enforced by the posting service inside a DB transaction and a deferred constraint trigger. Entries are immutable. |

**Ledger account design / normal balance**

- `platform_cash` — **asset**, debit-normal: cash held at HePaid for PaySplit.
- `beneficiary_payout` — **liability**, credit-normal: funds held for beneficiary transfers in flight before payout.
- `user_salary:{userId}` — **liability**, credit-normal: what PaySplit owes the user in their salary account.
- `user_wallet:{walletId}` — **liability**, credit-normal: what PaySplit owes the user in that Wallet.
- `platform_fees` — **income**, credit-normal: fees charged to users (v1: none / configurable).
- `fee_expense` — **expense**, debit-normal: HePaid fees borne by PaySplit.
- `rounding_residual` — **equity**, credit-normal: reserved for audit completeness; **not used** because floor rounding leaves the residual in `user_salary` (see §4).

**Balance rules**

- `posted_balance(account)` = sum of entries on transactions with `status IN ('succeeded','reversed')`, signed by the account's normal balance. (`reversed` originals stay posted; the reversal transaction's opposite entries net them to zero.)
- `available_balance(account)` for user liability accounts = `posted_balance` − pending holds, where a pending/processing transaction's hold is its net debit to that account (for a liability account: debits − credits across entries of `pending`/`processing` tx). For `user_salary`: pending beneficiary transfers reserve funds so Run Now / other splits cannot allocate them again.
- Balances are **always computed from entries** (SQL aggregate); no balance columns are edited directly anywhere. Concurrency: allocation/transfer creation locks the user's `user_salary` and the source `ledger_accounts` rows with `SELECT … FOR UPDATE` inside one DB transaction, then re-checks available balance ≥ amount.

**How each movement balances**

| Movement | Ledger transaction type | Status on create | Entries (Dr = debit, Cr = credit) |
|---|---|---|---|
| Salary credited to user's virtual account | `salary_received` | `pending` → `succeeded` when confirmed | Dr `platform_cash` (amount − provider fee if org bears fee), Dr `fee_expense` (provider fee if org bears fee), Cr `user_salary:{user}` (full confirmed salary amount). If fee bearer is Customer: Dr `platform_cash` (amount), Cr `user_salary` (amount). |
| Wallet allocation | `wallet_allocation` | `succeeded` immediately | Dr `user_salary:{user}` amount, Cr `user_wallet:{wallet}` amount. |
| Beneficiary transfer (created) | `beneficiary_transfer` | `pending` (then `processing`, final `succeeded`/`failed`) | On create: entries held, not posted: Dr `user_salary:{user}` amount, Dr `fee_expense` provider transfer fee, Cr `platform_cash` amount + fee. On `succeeded`: becomes posted. On `failed`: status `failed`, entries never posted, hold released. On provider reversal after success: new `reversal` tx with opposite entries. |
| Wallet → salary account | `wallet_to_salary` | `succeeded` immediately | Dr `user_wallet:{wallet}` amount, Cr `user_salary:{user}` amount. |
| User fee (future/config) | `fee` | `succeeded` | Dr `user_salary` (or wallet), Cr `platform_fees`. |
| Reversal / refund | `reversal` | `succeeded` | Exact opposite of original posted entries; references `reverses_transaction_id`; original row gets `status='reversed'`, `reversed_at` set; entries stay immutable. |
| Rounding residual | — | — | No ledger tx: floor-rounded percentage never exceeds base; remainder stays in `user_salary`. `rounding_residual` account stays at zero. |

All movements displayed in transaction history are `ledger_transactions` rows (`salary_received`, `wallet_allocation`, `beneficiary_transfer`, `wallet_to_salary`, `fee`, `reversal`). Duplicate provider events never create a second transaction because each creation has a unique reference/idempotency key.

### 3.6 Transfers, webhooks, jobs, notifications, admin, audit

| Table | Key columns / constraints |
|---|---|
| `transfers` | `id` PK, `user_id` FK, `allocation_id` FK **unique** (one transfer per allocation), `beneficiary_id` FK, `provider` default `hepaid`, `provider_transfer_id` unique nullable, `provider_reference` unique not null, `idempotency_key` unique not null, `amount_minor` check > 0, `fee_minor` default 0, `currency`, `status` enum(`initiated`,`pending`,`processing`,`succeeded`,`failed`,`reversed`,`uncertain`), `failure_reason`, recipient snapshot (`bank_code`,`account_number_masked`,`account_name`), `attempt_count` int default 1, `last_reconciled_at`, `completed_at`, timestamps. Index (`user_id`,`created_at` desc), (`status`). |
| `webhook_events` | `id` PK, `provider` text, `event_id` text, `event_type` text, `payload` jsonb (raw body stored as jsonb; original raw bytes verified before parse), `headers` jsonb (signature, event id/type; no secrets), `status` enum(`received`,`queued`,`processing`,`processed`,`failed`,`ignored`), `attempts` int default 0, `last_error`, `received_at`, `processed_at`. **Unique** (`provider`,`event_id`). |
| `jobs` | `id` PK, `type` text, `dedupe_key` unique not null, `payload` jsonb, `status` enum(`pending`,`processing`,`succeeded`,`failed`,`dead`), `attempts` int default 0, `max_attempts` int default 5, `run_after` timestamptz default now(), `locked_at`, `last_error`, timestamps. Index (`status`,`run_after`). |
| `notifications` | `id` PK, `user_id` FK nullable, `event_key` **unique** not null (e.g. `welcome:{userId}`, `kyc:{verificationId}:{status}`, `salary:{paymentId}`, `receipt:{txId}`, `transfer_failed:{transferId}`, `split_summary:{userId}:{YYYY-MM}`), `type`, `channel` default `email`, `recipient`, `subject`, `status` enum(`queued`,`sent`,`failed`,`skipped`), `provider_message_id`, `error`, `sent_at`, `created_at`. |
| `admin_runs` | `id` PK, `admin_user_id` FK users, `user_id` FK users, `type` default `salary_payin`, `amount_minor` check > 0, `submitted_amount_minor`, `confirmed_amount_minor`, `currency`, `provider_reference` unique not null, `provider_transaction_id` nullable, `status` enum(`pending`,`confirmed`,`split_pending`,`completed`,`failed`), `salary_payment_id` FK nullable, `split_execution_id` FK nullable, `result` jsonb, `is_test` bool default true, timestamps. |
| `audit_logs` | `id` PK, `actor_type` enum(`user`,`admin`,`system`), `actor_id` uuid nullable, `action` text, `entity_type`, `entity_id`, `metadata` jsonb (masked only), `ip`, `user_agent`, `created_at`. Append-only; index (`actor_id`,`created_at` desc), (`entity_type`,`entity_id`). |
| `wallet_movements` | optional convenience view/table — not needed: wallet→salary is `ledger_transactions` type `wallet_to_salary` with `metadata.walletId` and unique `idempotency_key`. |

`admin_users` from the TODO draft is **replaced by `users.role = 'admin'`** (single credential store, one session system, strict role guards, separate `/admin` area). This is recorded in the open decisions section.

---

## 4. Split algorithm

Inputs:
- `base_amount`: automatic/admin = confirmed `salary_payments.amount_minor`; manual Run Now = current **available unallocated** `user_salary` ledger balance (posted credits − posted debits − pending holds).
- `pool`: automatic/admin = `base_amount`; manual = the same available balance.
- Rules: user's `split_rules` where `status='active'`, `deleted_at is null`, ordered by **`priority ASC, created_at ASC, id ASC`** (priority 1 highest; equal priority → earlier created first).

Steps (pure function `planSplit(baseAmount, pool, rules)` with `BigInt` math):
1. `remaining = pool`.
2. For each rule in order:
   - `requested = method === 'fixed' ? value : (baseAmount * value) / 10000n` (integer division = **floor to whole kobo**; `value` is basis points for percentage; percentage base is always the **original** salary/pool, never the shrinking remainder). If `requested === 0n` → mark allocation `skipped`, `skip_reason='zero_amount'`; continue.
   - If `requested <= remaining`: allocate `requested`; `remaining -= requested`; status planned/succeeded.
   - Else: **skip the rule completely (never partial)**, record `status='skipped'`, `skip_reason='insufficient_funds'`, `requested_minor=requested`, `available_before_minor=remaining`; continue with the next rule using unchanged `remaining`.
3. Never allocate more than `pool`: the sum of all allocations ≤ `pool` by construction; final `remainder = pool − Σ allocated`. Remainder stays in `user_salary` (no automatic movement, no rounding account).
4. Rounding: only floor; no rule rounds up; percentage requests sum may be ≤ 100% (percentages > 100% are allowed by validation only up to 100% per rule; if combined percentages exceed 100%, lower-priority rules are skipped by insufficient funds).

Wallet allocations post the ledger immediately (`wallet_allocation`, `succeeded`). Beneficiary allocations create a transfer and stay `pending`/`processing` until the provider result (webhook/reconcile); pending amounts are held and never counted as successful. Each rule's check is against the execution's `remaining` **and** the live available ledger balance in the same locked DB transaction.

**Execution status** (computed after allocations; recomputed when pending transfers resolve):
- any allocation `pending`/`processing` → execution `pending` (exposed as Pending);
- else if ≥1 succeeded and (≥1 skipped or failed) → `partially_completed`;
- else if all allocations succeeded (and at least one allocation) → `successful`;
- else (no allocation succeeded, or all skipped/failed) → `failed` (reasons recorded per allocation);
- zero active rules → no execution row is created; salary remains unallocated in the salary account.
- Rule pause/delete affects future executions only. Snapshots on `split_allocations` keep history intact after edits/deletes.

**Automatic vs manual**
- Automatic: one execution per confirmed salary payment, enforced by unique partial index `(salary_payment_id)`; concurrent delivery/reconcile of the same salary payment hits the constraint and becomes a no-op. Run inside a DB transaction with `INSERT … ON CONFLICT DO NOTHING` and row locks.
- Manual Run Now: client sends `Idempotency-Key`; requires review confirmation (preview computed by planner, then `POST /api/v1/splits/run-now` with confirmation token/expected amounts validated against fresh plan). Only eligible unallocated salary balance is used; a per-user `pg_advisory_xact_lock` serialises concurrent runs. Creates a separate execution with `trigger='manual'`, `salary_payment_id=null`. Result statuses returned per allocation.
- Admin pay-in: admin initiates through HePaid → salary payment confirmed via the same webhook/verify path → same automatic split engine runs, linked to `admin_runs`.

**Expected salary date (FR-08):** `expected_salary_day` 1–31; next expected date computed in `Africa/Lagos`: candidate day clamped to the last day of the month (28/29/30/31 aware); if today is after this month's clamped date, use next month clamped. It is display-only and never triggers any execution.

---

## 5. Idempotency keys

| Operation | Key / reference | Enforcement |
|---|---|---|
| HePaid webhook | `(provider='hepaid', event_id)`; job dedupe key `wh:hepaid:{eventId}` | `UNIQUE(webhook_events.provider, event_id)`, `UNIQUE(jobs.dedupe_key)`; duplicate returns 200 no-op. |
| Salary payment | `salary:{provider}:{providerTransactionId}`, provider reference; unique `(provider, provider_transaction_id)` and `(provider, provider_reference)` | Insert `ON CONFLICT DO NOTHING`; only one salary payment row per provider credit. |
| Salary ledger posting | transaction reference = `sal:{salaryPaymentId}`, idempotency_key same | `UNIQUE(ledger_transactions.reference)` and unique idempotency key. |
| Automatic/admin split execution | execution reference = `split:auto:{salaryPaymentId}`, idempotency_key same | `UNIQUE(split_executions.reference)` + unique partial index on `salary_payment_id`. |
| Manual Run Now | client `Idempotency-Key` header → execution key `manual:{userId}:{clientKey}`, reference `split:manual:{executionId}` | unique execution idempotency_key; advisory lock per user; repeat returns stored execution result. |
| Allocation | allocation idempotency_ref = `alloc:{executionId}:{ruleId}`; ledger tx ref = `ltx:alloc:{allocationId}` | unique `split_allocations.idempotency_ref`; unique ledger reference. |
| Transfer | `transfers.provider_reference = trf:{allocationId}`, `transfers.idempotency_key = trf:{allocationId}` (sent as HePaid `Idempotency-Key`) | unique `transfers.allocation_id`, unique provider_reference, unique idempotency_key. Retries/reconcile reuse the same key; never insert a second transfer row for the allocation. |
| Transfer reversal ledger | `rev:trf:{transferId}` | unique `reverses_transaction_id` + unique ledger reference. |
| Wallet → salary | client `Idempotency-Key` → ledger tx key `w2s:{userId}:{clientKey}` | unique `ledger_transactions.idempotency_key`; repeat returns same transaction. |
| Admin pay-in | `admin_runs.provider_reference = payin:{runId}`, HePaid `Idempotency-Key = payin:{runId}` | unique provider_reference; one run record per submission. |
| Notifications | `notifications.event_key` per event (`salary:{paymentId}`, `receipt:{txId}`, `kyc:{verificationId}:{status}`, `transfer_failed:{transferId}`, `split_summary:{userId}:{YYYY-MM}`, `welcome:{userId}`) | unique event_key; one email per event. |

---

## 6. State machines

### 6.1 Salary payment
```
pending ──confirm(verify/webhook)──► confirmed ──provider reversal──► reversed
   └────────provider failure──────► failed
```
- `confirmed` only after provider status `Succeeded`/confirmed credit; only then are funds available and auto-split triggered.
- No backwards transitions; duplicate events are no-ops.

### 6.2 Split execution
```
pending ──worker──► processing ──► successful
   ▲                    ├──────► partially_completed
   └──awaiting transfers┘├──────► failed
        (pending)         └──────► pending (waiting on provider confirmations, re-entered from webhook/reconcile)
```
- `successful`: all allocations succeeded.
- `partially_completed`: ≥1 succeeded and ≥1 skipped/failed, none pending.
- `failed`: no allocation succeeded and execution cannot complete.
- `pending`: relevant transactions awaiting confirmation.
- `processing` is internal while the executor runs; terminal states never reopen.

### 6.3 Split allocation
```
pending ──► processing ──► succeeded ──provider reversal──► reversed
   │            └────────► failed
   ├────────► skipped (insufficient_funds | zero_amount | not_eligible)  [terminal, no ledger]
   └────────► succeeded (wallet allocation posts immediately)
```
- `requested_minor`, `available_before_minor`, `allocated_minor` recorded; skipped rules never hold funds.

### 6.4 Transfer
```
initiated ──provider accepted──► pending ──► processing ──► succeeded ──provider reversal──► reversed
    │                               │            └────────► failed
    ├──provider rejected──► failed  └──► uncertain ──reconcile GET──► pending/processing/succeeded/failed
    └──timeout/5xx───────► uncertain
```
- `uncertain` blocks re-submission until provider queried. Reconcile uses GET by provider transfer id/reference; if provider has no record, retry create with the **same** `Idempotency-Key` / deterministic reference. Never create a second transfer row.
- `failed`: hold released, no posted ledger entries; reason stored.
- `reversed` after success: post reversal ledger tx once, update allocation → `reversed`, transfer → `reversed`.

### 6.5 KYC status
```
not_started ─► in_progress ─► pending_review ─► approved
                    ▲   │            ├──────► action_required ──► in_progress
                    │   └────────────┼──────► rejected ──► in_progress (retry, new attempt_no)
                    │                └──────► action_required
 approved ──provider requires recheck──► reverification_required ──► in_progress
```
- Provider statuses mapped consistently in the KYC adapter; only `approved` (and not `reverification_required`) satisfies the backend eligibility guard (`requireEligibleFinancialUser`). `pending_review` is never displayed as approved.
- Restricted actions (activate/execute rule, transfer to beneficiary, move wallet→salary, salary account provisioning, admin pay-in) require approved KYC; draft rule/wallet/beneficiary CRUD remains allowed before approval.

### 6.6 Salary account
```
pending ──provider──► active ──close──► deallocated
   └────provider fail──► failed ──retry──► pending
```
One account per user (`UNIQUE(user_id)`); repeat provisioning returns existing account/status.

---

## 7. API conventions

- REST JSON under `/api/v1` for customers, `/api/admin` for admins. Plural nouns, HTTP verbs, standard status codes. Errors: `{ "error": { "code": "snake_case", "message": "human sentence", "details": {...} } }`. Zod validation returns 422 with field details.
- Auth: Better Auth session cookie; every query filters by session `user_id`; admin routes require `role='admin'` (403 otherwise). Restricted financial mutations call the KYC eligibility guard on the backend.
- Financial POSTs require `Idempotency-Key` where applicable; money is accepted/returned as integer kobo and formatted `₦` in UI.
- Raw body required for `POST /api/webhooks/hepaid` (no session auth; signature authenticity only).
- Logging helper redacts/never logs secrets, full BVN/NIN, full account numbers, tokens, passwords; `audit_logs` stores masked metadata only.

---

## 8. Open decisions

| # | Decision | Status / owner | Notes |
|---|---|---|---|
| 1 | **KYC provider** for Nigeria BVN/NIN + liveness (e.g. Dojah / Prembly free sandbox) | **Decided by user 2026-12-21: Dojah sandbox** | Implemented at T1.5 (`lib/kyc/dojah.ts`, base `https://sandbox.dojah.io`). Direct BVN/NIN + liveness calls are synchronous and need no OTP code; Dojah OTP messaging returns 402 when the sandbox wallet balance is zero, so the code step only runs for providers that require it. Live smoke: `KYC_LIVE_SMOKE=1 npx vitest run tests/kyc-live.test.ts`. |
| 2 | **International KYC markets** | Launch v1 with **Nigeria (NGN)** KYC flow; country config supports `NG` and an extensible config map for other jurisdictions | Brief specifies Nigerian candidates; PRD international fields can be configured later. |
| 3 | **Admin pay-in simulation on HePaid** | Verify in T7.4; if HePaid test mode has no way to simulate an incoming credit to a virtual account, **ASK USER** before a workaround | Candidate mechanisms: HePaid test-balance transfer to the user's virtual-account bank number (e.g. Wema `035`), Monnify bank simulator, or HePaid console. Record test activity as `is_test=true`. |
| 4 | **Local database** | **Confirmed in T0.4:** local Postgres via embedded Postgres binary binaries managed by `npm run db:start` / `db:stop` (data in `.pgdata/`, git-ignored); tests use a separate embedded instance on port 55439; production Supabase Postgres | Supabase project credentials needed at deploy (T9.1) or earlier if user provides them. |
| 5 | **Hosting accounts** | Vercel + Supabase free-tier accounts; user to provide/guide at T9.1 | Also public HTTPS tunnel for local HePaid webhook testing if needed. |
| 6 | **Fees** | Platform bears HePaid fees in v1 (salary user credited full confirmed amount; transfer fee booked to `fee_expense`). No user-facing fees in v1. | Keep `platform_fees` account and fee entries for future configurability. |
| 7 | **Salary identification** | Dedicated virtual salary account ⇒ every confirmed credit into it is treated as a salary receipt (`salary_payments`), configurable behind one service function | Provider has no salary flag; document limitation; unknown/non-salary credits cannot occur on a dedicated account except misdirected transfers, which admin can review. |
| 8 | **Equal-priority tie-break** | Earlier `created_at` first, then `id` (UUID) as final deterministic tie-break | Matches PRD FR-15 ("earlier-created rule executes first"). |
| 9 | **Email verification link vs code** | Email verification link (Better Auth token, expiring, resend rate-limited) | Resend control on verify page; reset password also emailed link. |
| 10 | **Notification preferences** | Mandatory: welcome/email verification, KYC result, security/password resets. Optional (toggleable): salary received, split summary, receipts. Failed-transfer alerts treated as service notices (sent; preference can be added later). | Email content never includes full BVN/NIN or full account numbers; masked only. |
| 11 | **Transaction limits** | None configured in v1 test mode; validation placeholder in config | PRD marks limits provider-dependent. |
| 12 | **Statement/receipt formats** | CSV columns and PDF layout finalised in T5.2/T5.3; totals must reconcile with transactions in range | Receipt available for successful transactions. |

---

## 9. Milestone mapping (from `TODO.md`)

M1 Foundation (Phase 1) → M2 Payments backend (Phase 3) → M3 Split backend (Phase 4) → M4 Records/emails (Phase 5) → M5 Customer web app (Phase 6) → M6 Admin (Phase 7) → M7 Release (Phase 9). Stop at each `MILESTONE <n> STOP` and wait for user confirmation.
