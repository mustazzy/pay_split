# PaySplit — Demo Video Script

**Video:** [`video/out/paysplit-demo.mp4`](video/out/paysplit-demo.mp4) — 4:45 (285s), 1920×1080, 30 fps.

Built with Remotion from real captures of the live app at `https://paysplit-ten.vercel.app`.

## How it is made

1. **Live capture** — `video/scripts/capture-live.mjs` drives the live app with Playwright (customer and admin flows, a visible cursor and click ripples, plus mobile screenshots). Pause lengths are timed from the narration manifest so every scene has enough footage.
2. **Narration** — `video/scripts/generate-voiceover.mjs` turns the scene narration in `video/src/scenes.json` into MP3 voiceover (`video/public/voice/`).
3. **Composition** — `video/src/Demo.tsx` and `video/src/parts.tsx` lay out the clips, motion graphics, captions, and voiceover for Remotion.

## Regenerate

```bash
node video/scripts/generate-voiceover.mjs
# capture the live app (admin credentials come from .env; a test pay-in is submitted during capture)
node video/scripts/capture-live.mjs
cd video && npx remotion render PaySplitDemo out/paysplit-demo.mp4 --concurrency=4 --crf=18
```

## Scene list

| Start | Scene | On screen | Narration |
|---|---|---|---|
| 0:00 | Salary splitting on autopilot | 0:20 | Every payday, salary arrives, and the money you meant to save often slips away first. PaySplit splits each confirmed salary automatically, using rules you control, and records every movement in an auditable ledger. |
| 0:19 | Set the rules once. Every salary follows them. | 0:27 | Here's how it works. Ada creates savings wallets, adds beneficiaries, and writes split rules: a fixed amount or a percentage of her salary, in priority order. When salary is confirmed, PaySplit runs the rules once, skips anything it can't fully fund, and keeps the rest in her salary account. |
| 0:47 | Sign in and see the whole picture | 0:20 | Let's sign in as Ada. Her dashboard shows the dedicated virtual salary account, salary received this month, the amount successfully allocated, her wallet balances, and what remains in the salary account. |
| 1:07 | Give every naira a named place to go | 0:15 | Wallets give part of each salary a named place to go. Each shows a ledger-backed balance, a savings target with progress, and the split rule that funds it. |
| 1:22 | Send money to people you support | 0:16 | Beneficiaries are the people Ada supports. Account names are resolved with the bank before saving, account numbers stay masked, and each beneficiary links to one rule. |
| 1:39 | Fixed or percentage, in priority order | 0:25 | Split rules are the heart of PaySplit. Each targets one wallet or beneficiary, allocating a fixed amount or a percentage of the confirmed salary, in priority order. If a rule can't be fully funded, it is skipped, and the remainder stays in the salary account. |
| 2:03 | Preview before anything moves | 0:16 | The same engine powers automatic splits and a manual Run Now. The review shows exactly what would move before anything is submitted, including rules that would be skipped. |
| 2:19 | Every execution, rule by rule | 0:16 | Split history keeps every execution. The breakdown shows each rule's requested and allocated amount, skip reasons, the remainder, and links to the transactions. |
| 2:35 | Transactions you can trace and export | 0:16 | Transactions are ledger-backed and filterable. Opening one shows the parties, references and related split, with receipt and CSV or PDF statement downloads. |
| 2:52 | Works on a phone, down to 320 pixels | 0:13 | The customer experience works on a phone without horizontal scrolling. Settings covers profile, expected payday, notifications, and password. |
| 3:05 | A separate, audited back office | 0:21 | Staff have a separate, audited admin console with platform totals, searchable users, and pay-in eligibility. Opening a user shows their verification, salary account, destinations, rules and past outcomes. |
| 3:26 | One engine, admin triggered | 0:14 | For an eligible user, an admin submits a clearly labelled test pay-in. The same split engine runs, and the result is recorded in the run history. |
| 3:40 | Every run and every salary, traceable | 0:16 | Every salary transaction is traceable by provider reference and per-rule outcome, and this history stays even after a user edits a rule or removes a destination. |
| 3:56 | Built for correctness where money moves | 0:30 | Under the hood, a double-entry ledger is the source of truth: immutable entries, corrected with reversals. Idempotency keys ensure a salary is split once and retried transfers never pay twice. Postgres constraints and row locks prevent double allocation, KYC is enforced on the backend, and admin actions are audited. |
| 4:26 | Salary splitting you can audit | 0:18 | PaySplit is live at paysplit-ten.vercel.app. It's built with Next.js, TypeScript, Postgres and Drizzle, Better Auth, and the HePaid and Dojah sandboxes. Thanks for watching. |

Total runtime: **4:45**.
