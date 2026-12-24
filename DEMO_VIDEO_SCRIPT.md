# PaySplit — Demo Video Script

**Video:** [`video/out/paysplit-demo.mp4`](video/out/paysplit-demo.mp4) — 3:15, 1280×720, 30 fps.
Built with Remotion from the real screenshots produced by the Playwright customer and admin journeys (`test-results/screenshots`).

Re-render it with:

```bash
cd video
npm install
npx remotion render PaySplitDemo out/paysplit-demo.mp4
```

The scenes are defined in [`video/src/scenes.ts`](video/src/scenes.ts) and the composition in [`video/src/Demo.tsx`](video/src/Demo.tsx).

## Scene list

| Time | Scene | On-screen message |
|---|---|---|
| 0:00–0:06 | Intro | PaySplit — salary splitting on autopilot. |
| 0:06–0:14 | Problem | Most salary is spent before the important transfers happen; PaySplit routes the confirmed salary using user-defined rules. |
| 0:14–0:21 | Verify identity | Profile setup and BVN/NIN verification with liveness; KYC gates every disbursement. |
| 0:21–0:34 | Dashboard | Salary account, split activity, balances and onboarding prompts in one place. |
| 0:34–0:43 | Savings wallets | Create a wallet, set a target, and link a split rule. |
| 0:43–0:52 | Beneficiaries | Look up an account name, save the beneficiary, and link a rule. |
| 0:52–1:04 | Split rules | Fixed amount or percentage of the confirmed salary, ordered by priority. One rule per destination. |
| 1:04–1:12 | Split history | Every execution with trigger, status, requested and allocated totals. |
| 1:12–1:21 | Split breakdown | Each rule's requested and allocated amount, skip reasons and the remainder. |
| 1:21–1:30 | Manual Run Now | Preview the allocation, then run it through the same idempotent engine as automatic splits. |
| 1:30–1:38 | Wallet to salary | Move wallet savings back to the salary account as an internal ledger movement. |
| 1:38–1:49 | Transactions and statements | Filter the ledger-backed history, open a transaction, download a receipt or a CSV/PDF statement. |
| 1:49–1:57 | Transaction detail | Parties, references, reversal links and the related split and receipt. |
| 1:57–2:05 | Settings | Profile, expected payday, notification preferences and password. |
| 2:05–2:17 | Mobile | Dashboard, transactions and settings work at 320px without horizontal overflow. |
| 2:17–2:25 | Admin overview | Totals for users, verification and confirmed salary, plus searchable users and pay-in eligibility. |
| 2:25–2:33 | Admin user detail | Profile, verification, salary account, destinations, rules and execution outcomes. |
| 2:33–2:43 | Test pay-in | Pick an eligible user, review rules, submit a test salary credit and see the same split engine run. |
| 2:43–2:51 | Admin audit trail | Salary transactions with provider references and per-rule outcomes; history survives user edits. |
| 2:51–3:07 | Under the hood | Double-entry ledger, idempotency, Postgres constraints and locks, backend KYC gate, audited admin role. |
| 3:07–3:15 | Outro | PaySplit — salary splitting you can audit. Next.js + TypeScript + Postgres + Drizzle, Better Auth, HePaid test mode, Dojah sandbox, ZeptoMail. |

## Optional live narration script

> **0:00** PaySplit automatically routes a user's salary into savings wallets and beneficiary transfers using rules they define. It runs on payday or on demand, and every movement is recorded in a double-entry ledger.
>
> **0:14** A new user registers, verifies their email, completes their profile and passes Nigerian BVN/NIN identity verification with liveness. Unverified users can still set up wallets, beneficiaries and draft rules, but every disbursement is blocked on the backend until KYC passes.
>
> **0:21** The dashboard shows the dedicated virtual salary account, balances, split activity and clear next steps.
>
> **0:34** Users create savings wallets with optional targets, and add beneficiaries after a bank account-name lookup.
>
> **0:52** Split rules can be a fixed amount or a percentage of the original confirmed salary, ordered by priority. Each wallet or beneficiary can have one rule, enforced by the database.
>
> **1:04** When a salary credit is confirmed, the split engine runs once for that payment. Insufficient funds skip the rule rather than partially fulfilling it, and any remainder stays in the salary account. The split history shows exactly what happened, per rule.
>
> **1:21** The same engine powers a manual Run Now, with a preview before execution. Wallet savings can be moved back to the salary account, and transactions show a complete ledger-backed record with receipts and CSV/PDF statements.
>
> **2:05** The customer experience works on mobile at 320px without horizontal overflow.
>
> **2:17** The admin area is separate: staff sign in, see overview totals, search users, review destinations and rules, start a clearly labelled test pay-in for eligible users, and trace every run and salary transaction.
>
> **2:51** Under the hood, the ledger is double-entry with immutable entries and reversal support. Idempotency keys, row locks and deferred database constraints make duplicate webhooks, retries and concurrent splits safe. KYC is enforced on the backend and admin actions are audited.
