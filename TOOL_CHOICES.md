# PaySplit — Tool-Choice Writeup

This document explains the tools, sandboxes, platforms, languages and frameworks used to build PaySplit, and why each was chosen. The guiding constraints were: build end to end in one week, use free sandboxes only, handle money with real accounting discipline, and ship a single deployable that is easy to run and review.

## Language

| Choice | Why |
|---|---|
| **TypeScript** | One typed language across the frontend, API routes, database access and tests. Shared money types and Zod schemas reduce drift between client and server, and strict typing catches contract mistakes before runtime. |
| **SQL / PostgreSQL** | Money records need relational integrity: foreign keys, unique constraints, row locks and transactions. Postgres gives us all of those plus `SELECT … FOR UPDATE`, advisory locks and deferred constraint triggers. |

## Application framework

| Choice | Why |
|---|---|
| **Next.js 16 (App Router)** | One deployable serves the customer app, the admin app, the versioned JSON APIs, the provider webhook receivers and the protected cron routes. Server Components keep data pages fast, route handlers handle the raw webhook body, and Vercel hosts it natively on the free tier. |
| **React 19** | Component model for the dashboard, forms, split-rule builder and admin screens. Server + client components compose well for the mix of data and interaction in the app. |
| **Tailwind CSS v4** | Fast, consistent styling that matches the Figma design tokens without a separate stylesheet pipeline. |
| **shadcn/ui + Base UI** | Accessible, unstyled-ish primitives (dialog, button, inputs, tabs) that we can style to match the Figma designs while keeping keyboard and focus behaviour correct. |

Alternatives considered: a separate Express/Fastify API + Vite SPA. Rejected for a one-week build because it doubles deployment, auth cookies and environment setup. Next.js also gives us `after()` for fast webhook acknowledgement and background work.

## Database and data access

| Choice | Why |
|---|---|
| **PostgreSQL** | The ledger, split rules, transfers and idempotency keys all rely on transactional integrity and unique constraints. |
| **Supabase Postgres (free tier) in production** | Free managed Postgres with a connection pooler; the app only needs a `DATABASE_URL`. |
| **Embedded Postgres (npm `embedded-postgres`) locally and in tests** | No Docker or local Postgres install is required. `npm run db:start` and the Vitest/Playwright setup start a real Postgres, so tests exercise actual constraints and SQL rather than an in-memory substitute. |
| **Drizzle ORM + drizzle-kit** | Typed queries close to SQL, with plain SQL migration files committed in `drizzle/`. The schema and migrations are readable and reviewable, and the driver (`postgres` with `prepare: false`) is compatible with Supabase transaction pooling. |

Alternatives considered: Prisma. Drizzle gives thinner SQL control (important for locking and ledger triggers) and simpler SQL migrations.

## Authentication

| Choice | Why |
|---|---|
| **Better Auth** | Real email + password auth with secure password hashing, email verification, password reset, sessions and database-backed rate limiting. It runs inside Next.js and stores data in our own Postgres. |
| **Role-based admin isolation** | Admin is not a separate credential store: admins are users with `role = 'admin'`, while `/admin` pages and `/api/v1/admin/*` guards reject customer sessions. This keeps one auth system, one session cookie, and a clear authorization boundary. |

Alternatives considered: Auth.js/NextAuth. Better Auth's built-in verification/reset/rate-limit primitives and database-backed sessions reduced the amount of bespoke security code.

## Payments — HePaid sandbox (test mode)

HePaid was provided with the brief, so it is the primary payment integration.

Used for:
- dedicated virtual salary collection accounts,
- bank list and account-name enquiry,
- beneficiary transfers,
- signed webhooks (`HePaid-Signature`, `HePaid-Event-Id`),
- credits lookup for reconciliation.

Why:
- It exposes the full flow from collection account to payout in test mode, with signed webhooks.
- All writes take an `Idempotency-Key`, which pairs naturally with our transfer idempotency model.

Design choices around it:
- Transfers are created with deterministic references (`trf:<allocationId>`) and reconciled before any retry.
- Webhooks are verified against the raw body with a timestamp tolerance and constant-time compare, stored by unique event id, and processed asynchronously.
- HePaid's test API does not document a way to simulate an incoming credit to a virtual account, so the admin "test pay-in" records a clearly labelled test salary credit through the same salary-credit and split pipeline. Real gateway credits still arrive through the webhook + reconcile path.

## KYC — Dojah sandbox

| Choice | Why |
|---|---|
| **Dojah sandbox** | Nigerian BVN/NIN verification plus a liveness step in test mode, which matches the brief's regional requirement. |
| **Provider adapter + deterministic stub** | The app only sees a small internal KYC state machine. Dojah lives behind an adapter; tests use a deterministic stub so the suite is fast and reproducible, while the live path is wired for sandbox keys. |

Sensitive identifiers (BVN/NIN, beneficiary account numbers) are stored encrypted at rest with AES-256-GCM (`ENCRYPTION_KEY`) and masked in the UI.

## Email — ZeptoMail SMTP

| Choice | Why |
|---|---|
| **ZeptoMail SMTP via nodemailer** | Credentials were provided in the brief and it needs no new account. Transactional email (verification, reset, split/transfer notifications) is keyed by unique event keys in a `notifications` table so the same event is never emailed twice. |
| **Per-user preferences** | Users can opt into notification categories; service notices remain always-on. |

## Validation, PDF/CSV, formatting

| Choice | Why |
|---|---|
| **Zod** | Shared validation on API handlers and forms, with typed parsing at the boundary. |
| **pdf-lib + hand-written CSV** | Pure-JS PDF generation works on serverless. Receipts and statements are generated from ledger records, not from user-supplied text. |
| **date-fns + Intl helpers** | Consistent date/number formatting, with tabular numbers for money. |

## Testing

| Choice | Why |
|---|---|
| **Vitest** | Fast unit and integration tests against a real embedded Postgres; provider clients are stubbed at the adapter boundary. Covers ledger invariants, idempotency, constraints, authorization, KYC gates, and UI components. |
| **Playwright** | Real browser journeys for the customer and admin flows, including accessibility checks and mobile viewport checks. The e2e run starts its own server, database, HePaid mock and SMTP capture. |

## Hosting and async work

| Choice | Why |
|---|---|
| **Vercel (free tier)** | Native Next.js hosting, HTTPS, and cron support. One deployable serves web, API, webhooks and cron. |
| **DB-backed jobs/outbox + protected cron routes** | No external queue service is needed. Webhooks verify and store the event, return 200 quickly, then process through `after()` with cron as the recovery path. |

## Design workflow

| Choice | Why |
|---|---|
| **Figma MCP + Stitch** | The provided Figma web frames are the visual target. Stitch was used for design generation/code round-trips where a screen needed a variant. `DESIGN.md` and `SITE.md` record the extracted system so the UI stays consistent. |

## Explicit non-choices / gaps

- **No analytics or metrics warehouse.** Out of scope for the one-week build; documented as an accepted gap in `DOD.md`.
- **No separate native mobile app.** Mobile is treated as a first-class responsive layout, matching the brief's "mobile designs are for parity".
- **No external message queue.** The ledger and job tables provide the durability we need at this scale.
