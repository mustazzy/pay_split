# PaySplit — PRD §15 Definition of Done

**Live deployment:** https://paysplit-ten.vercel.app (Vercel + Supabase; smoke-tested 2026-12-24).

Walked line by line against the PRD (FR-01…FR-33). Status is based on the
code, automated tests and the M5/M6 browser journeys.

| # | PRD §15 item | Status | Evidence / note |
|---|---|---|---|
| 1 | Register with first name, last name, email, password and confirm password | Pass | `/register`, `POST /api/v1/auth/register`, `tests/auth.test.ts`, customer journey e2e |
| 2 | Email verification works reliably | Pass | Better Auth verification mail, `/verify-email`, `tests/auth.test.ts` |
| 3 | Dashboard after email verification; resume onboarding | Pass | `/dashboard`, onboarding gates, `tests/dashboard-page.test.tsx` |
| 4 | Country and phone collected during profile setup | Pass | `/onboarding/profile`, `tests/onboarding-api.test.ts` |
| 5 | Nigeria BVN-or-NIN flow and liveness stage | Pass | `/onboarding/identity`, `lib/kyc/config.ts` (Dojah test sandbox), `tests/kyc-api.test.ts` |
| 6 | International KYC fields for supported jurisdictions | Pass | `INTERNATIONAL_DOCUMENT_TYPES`, config per country, `tests/kyc-api.test.ts` |
| 7 | Restricted financial actions blocked before verification | Pass | `requireFinancialSession`, `requireEligibleFinancialUser`, `tests/authorization.test.ts`, `tests/kyc-status.test.ts` |
| 8 | Dedicated virtual salary collection account | Pass | `POST /api/v1/salary-account`, HePaid virtual accounts, `tests/salary-account.test.ts` |
| 9 | Salary account details shown and copy/share | Pass | `components/salary-account/*`, `tests/salary-account-ui.test.tsx` |
| 10 | Set and edit expected monthly salary date | Pass | `/settings`, `tests/settings-page.test.tsx`, `tests/settings-forms.test.tsx` |
| 11 | Expected date never triggers a split | Pass | `tests/expected-salary-date.test.ts` |
| 12 | Create and manage categorised Wallets and Beneficiaries | Pass | `/wallets`, `/beneficiaries`, API tests, customer journey e2e |
| 13 | Wallet target amount and target progress | Pass | Wallet target edit + progress, `tests/wallets-pages.test.tsx`, customer journey e2e |
| 14 | Save Wallet/Beneficiary without a rule or save and create rule | Pass | Beneficiary "Save and create rule", wallet rule links, `tests/beneficiary-create-form.test.tsx` |
| 15 | One rule per Wallet or Beneficiary | Pass | Partial unique indexes `split_rules_one_rule_per_*`, `tests/migrations.test.ts`, `tests/split-rules-api.test.ts` |
| 16 | View and reconfigure the existing rule from destination detail | Pass | Wallet/Beneficiary links to `/split?edit=`, `tests/split-rule-actions.test.tsx` |
| 17 | Fixed-amount and percentage rules with priorities | Pass | `lib/split-rules`, planner, `tests/split-planner.test.ts` |
| 18 | Percentage base = original confirmed salary | Pass | `planSplit`, `tests/split-planner.test.ts`, `tests/split-execution.test.ts` |
| 19 | Automatic splits and manual Run Now without duplicate allocation | Pass | Idempotency + advisory locks, `tests/split-execution.test.ts`, `tests/split-execution-history.test.ts` |
| 20 | Insufficient funds, skipped rules and remainder | Pass | Planner skip rule + execution snapshots, `tests/split-planner.test.ts`, `tests/reliability.test.ts` |
| 21 | Remaining salary stays in the salary collection account | Pass | Ledger `user_salary` balance, `tests/split-execution.test.ts` |
| 22 | Wallet-to-salary movements recorded accurately | Pass | `lib/wallets/move-to-salary.ts`, `tests/wallet-to-salary.test.ts`, `tests/wallet-to-salary-api.test.ts` |
| 23 | Dashboard shows consistent salary, allocation and balance data | Pass | `components/dashboard/*`, `tests/dashboard-service.test.ts` |
| 24 | Transaction history with accurate statuses and references | Pass | `/transactions`, `GET /api/v1/transactions`, `tests/transactions.test.ts` |
| 25 | Transaction detail and downloadable receipts | Pass | `GET /api/v1/transactions/[id]/receipt` (PDF), `tests/transactions.test.ts`, `tests/transactions-pages.test.tsx` |
| 26 | CSV and PDF statements | Pass | `GET /api/v1/statements`, `tests/transactions.test.ts` |
| 27 | Wallet and Beneficiary detail pages show linked rule and activity | Pass | `/wallets/[id]`, `/beneficiaries/[id]`, page tests |
| 28 | Transactional email notifications for agreed events | Pass | ZeptoMail SMTP + notification preferences, `tests/settings-api.test.ts`, `tests/cron.test.ts` |
| 29 | Admin sign in, password reset and profile management | Pass | `/admin/sign-in`, `/admin/forgot-password`, `/admin/settings`, `tests/admin-auth.test.ts`, `tests/admin-pages.test.tsx` |
| 30 | Admin user list, verification status and confirmed salary totals | Pass | `/admin`, `/admin/users`, `tests/admin-dashboard.test.ts`, admin journey e2e |
| 31 | Admin can inspect salary transactions, destinations, rules and outcomes | Pass | `/admin/transactions`, `/admin/users/[id]`, `tests/admin-dashboard.test.ts` |
| 32 | Admin pay-in only for verified user with provisioned salary account; split shown | Pass | `/admin/payin`, eligibility guard, admin pay-in + run detail; see workaround note below |
| 33 | Admin runs traceable and outcomes represented accurately | Pass | `/admin/runs`, `/admin/runs/[id]`, `admin_runs` rows + audit logs, `tests/admin-dashboard.test.ts` |
| 34 | Double-entry ledger accurate and auditable | Pass | Deferred balance triggers, immutable entries, `tests/ledger.test.ts`, `tests/migrations.test.ts`, `tests/reliability.test.ts` |
| 35 | Duplicate events, timeouts, failed transfers and reversals handled safely | Pass | Webhook dedupe, reconcile, reversals, `tests/hepaid-webhook.test.ts`, `tests/transfer-service.test.ts`, `tests/salary-credit.test.ts` |
| 36 | Security, access control, privacy, reconciliation and compliance reviews complete | Pass (gaps noted) | T8.1 audit + `tests/security.test.ts`, `tests/security-hardening.test.ts`, `tests/authorization.test.ts`; see notes below |
| 37 | Success metrics instrumentation, reporting windows, owners | Gap (accepted) | No product analytics/metrics instrumentation was built in this 1-week build. Operational signals available: audit logs, admin runs, reconciliation results and server logs. |
| 38 | Must-have functional acceptance criteria pass functional/integration/e2e tests | Pass | Full Vitest suite + Playwright customer and admin journeys |

## Documented gaps and decisions

1. **HePaid test-mode salary pay-in.** HePaid's test API exposes virtual
   accounts and reads their credits (`GET /v1/virtual-accounts/{reference}/transactions`)
   but no documented sandbox endpoint that credits a virtual account. The admin
   pay-in flow therefore records a clearly labelled test salary credit
   (`admin_runs.is_test = true`) through the same salary-credit and split
   pipeline, and the UI states that it is test activity, not a live receipt. A
   real gateway sandbox transfer would still be picked up by the webhook and
   reconciliation path.
2. **Success metrics (§15 item 37).** No analytics SDK or metrics warehouse was
   in scope for the one-week build. The admin console and audit log provide the
   operational reporting that exists today.
3. **KYC provider.** Dojah test mode is wired via `lib/kyc/dojah.ts` with a
   deterministic stub provider for automated tests. Live KYC requires a live
   Dojah key; no provider code changes are needed.
