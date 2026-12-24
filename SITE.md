# PaySplit Site Constitution

## 1. Core Identity

- **Project name:** PaySplit
- **Mission:** Help salaried workers split each confirmed salary into savings wallets and beneficiary transfers automatically, with a clear ledger and history for every movement.
- **Target audience:** Nigerian salaried workers who receive a regular monthly salary and want discipline, savings, and family support handled on payday.
- **Voice:** Plain, calm, direct, and reassuring. Explain what happened, what it costs, and what to do next. Never shame the user or hide financial detail behind vague language.
- **Figma reference:** [PaySplit (Copy)](https://www.figma.com/design/KlJhBZvnaugNYpR9O85D1q/PaySplit--Copy-), file key `KlJhBZvnaugNYpR9O85D1q`.
- **Design system:** `DESIGN.md`.
- **Product plan:** `PLAN.md` and `TODO.md`.

## 2. Visual Language

- **Vibe:** Airy, precise, operational fintech.
- **Primary aesthetic:** Neutral `#F7F7F7` canvas, white bordered surfaces, deep navy `#0F324A`, and a single clear Blue 500 `#33A7F5` action accent.
- **Typography:** Poppins for display and headings, Inter for body and interface. Tabular numbers for money and dates.
- **Shape:** Gently rounded controls (12px), contained cards (16 to 20px), small status pills, and a 64px white top bar with a Blue 500 active underline.
- **Motion:** Restrained, functional transitions only. No decorative loops, no neon glow, and no fake data.
- **Responsive stance:** Desktop web frames are the visual target. Mobile is a first-class layout with a top-bar menu drawer, 44px touch targets, and no horizontal page overflow.

## 3. Architecture & File Structure

PaySplit is a Next.js 16 App Router application with TypeScript, Tailwind CSS v4, shadcn/Base UI primitives, Drizzle ORM, PostgreSQL, and Better Auth.

```text
app/
  (auth)/                    Public auth routes (sign in, register, reset, verify)
  (onboarding)/onboarding/   Protected profile and KYC onboarding routes
  dashboard/                 Customer dashboard (T6.3 target)
  wallets/                   Wallet list and detail (T6.4 target, shell placeholder now)
  beneficiaries/             Beneficiary list and detail (T6.5 target, shell placeholder now)
  split/                     Split rules and history (T6.6/T6.7 target, shell placeholder now)
  transactions/              Transactions, receipts, statements (T6.8 target, shell placeholder now)
  settings/                  Profile, verification, account, notifications, security (T6.9 target, shell placeholder now)
  api/v1/                    Versioned customer and admin JSON APIs
  api/webhooks/              Provider webhook receivers
  api/cron/                  Protected scheduled jobs
components/
  app-shell/                 Shared protected app shell, responsive navigation, account menu
  auth/                      Auth layout, brand mark, form primitives, sign-out hook
  onboarding/                Onboarding steps and dashboard onboarding prompts
  salary-account/            Salary account card
  ui/                        Shared Base UI / shadcn primitives
lib/
  auth.ts                    Better Auth configuration
  auth/                      Guards, validation, app-shell session mapping
  db/                        Drizzle schema and client
  wallets/ beneficiaries/ split-rules/ splits/ transfers/ ledger/ salary-payments/ ...
tests/                       Vitest unit, API, and jsdom UI tests
```

### App shell contract

- `components/app-shell/app-shell.tsx` wraps protected customer pages with:
  - a skip link to `#main-content`,
  - the sticky top bar (`AppHeader`),
  - a single `<main id="main-content">` with max-width 1440px and responsive gutters.
- `AppShell` receives `activeHref` and `user.firstName` only. Do not expose full email addresses or sensitive identifiers in the shell.
- Navigation is defined once in `components/app-shell/nav-items.ts` and reused by desktop and mobile navigation.
- Protected placeholder routes redirect signed-out users to `/sign-in?next=<path>`.

## 4. Navigation Strategy

- **Desktop (1024px and above):** Horizontal primary navigation centered in the 64px top bar, ordered Dashboard, Wallets, Beneficiaries, Split, Transactions, Settings. Brand links to `/dashboard`. Right side shows the account pill with Settings and Sign out.
- **Mobile and tablet (below 1024px):** Brand on the left, 44px menu trigger on the right. The menu opens a right-side navigation drawer with backdrop, close button, signed-in user summary, vertical navigation links, and Sign out.
- **Active state:** The current section link uses `aria-current="page"`. On desktop it also shows a 2px Blue 500 underline at the bottom edge of the header.
- **Subroutes:** A nav item stays active for its section and descendant paths (for example `/split/history` keeps Split active).
- **Auth and onboarding:** Public auth uses `AuthShell`; onboarding uses `OnboardingShell`. Both stay separate from the authenticated app shell until the user returns to `/dashboard`.

## 5. Live Sitemap

### Public and onboarding routes

| Route | Purpose | State |
|---|---|---|
| `/` | Public landing entry | Existing |
| `/register` | Create account | Existing |
| `/sign-in` | Sign in | Existing |
| `/forgot-password` | Request password reset | Existing |
| `/reset-password` | Reset password with token | Existing |
| `/verify-email` | Verify email result | Existing |
| `/onboarding/profile` | Profile setup | Existing |
| `/onboarding/identity` | KYC submission and status | Existing |

### Customer app routes

| Route | Purpose | State |
|---|---|---|
| `/dashboard` | Customer home, onboarding prompts, salary account, summary, splits, wallets, recent activity | Shell integrated; page build in T6.3 |
| `/wallets` | Wallet list and create entry | Protected shell placeholder |
| `/wallets/[id]` | Wallet detail, target, activity, move to salary | Target T6.4 |
| `/beneficiaries` | Beneficiary list and create entry | Protected shell placeholder |
| `/beneficiaries/[id]` | Beneficiary detail, linked rule, transfers | Target T6.5 |
| `/split` | Split rules list, builder, review, Run Now | Protected shell placeholder |
| `/split/history` | Split execution history | Target T6.7 |
| `/split/history/[id]` | Split execution detail | Target T6.7 |
| `/transactions` | Transaction list, filters, search | Protected shell placeholder |
| `/transactions/[id]` | Transaction detail and receipt | Target T6.8 |
| `/settings` | Profile, verification, salary account, payday, notifications, security | Protected shell placeholder |

### Planned admin area

`/admin` and its subroutes are separate from customer auth and are planned for Phase 7.

## 6. Roadmap Backlog

### High priority

- Finish Phase 6 customer pages in `TODO.md` order: onboarding UI, dashboard, wallets, beneficiaries, split rules, split history, transactions, settings.
- Connect every page to the existing `/api/v1` endpoints and preserve backend KYC and idempotency gates.
- Implement every empty, loading, and error state from PRD §10.7.
- Run Playwright browser tests across all customer flows and check screenshots against the Figma web frames.

### Medium priority

- Replace shell placeholders with real pages as each task completes.
- Add consistent amount, date, and status formatting helpers across data surfaces.
- Add focused accessibility checks for labels, focus order, keyboard menus, and error announcements.
- Improve dashboard chart and activity visualizations once dashboard summary APIs are available.

### Low priority

- Add subtle transition polish for drawer, menu, and skeleton states.
- Add richer receipt and statement previews.
- Add admin dashboard views in Phase 7.

## 7. Creative Freedom Guidelines

- Follow the Figma web frames for structure, color, density, and key surfaces. Use judgment for responsive behavior and states the Figma draft does not show.
- Do not invent financial data, testimonials, statistics, or user photos. Use real API data or clear empty and loading states.
- Do not add navigation items beyond the approved order without updating this document and the TODO plan.
- Prefer removing decoration over adding more. Spend visual emphasis on balances, status clarity, and the next safe action.
- Keep money integer minor units in data and format only at the presentation boundary.
- Keep all customer screens inside the shared app shell once authenticated, and keep auth/onboarding focused on one task per screen.
