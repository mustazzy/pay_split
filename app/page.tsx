import type { Metadata } from "next";
import { BrandLogo } from "@/components/auth/brand-mark";
import { AllocationPreview } from "@/components/landing/allocation-preview";
import { TaglineReveal } from "@/components/landing/tagline-reveal";
import { ButtonLink } from "@/components/ui/button-link";

export const metadata: Metadata = {
  title: "Your salary, split automatically",
  description:
    "PaySplit routes your salary into savings wallets and the people you support on pay day, with a ledger entry for every kobo.",
};

const steps = [
  {
    title: "Your salary lands in one account",
    body: "A dedicated virtual account in your name receives your salary. Share the details with your employer or payroll team.",
  },
  {
    title: "Your rules run in priority order",
    body: "Each wallet or beneficiary gets its fixed amount or a percentage of the original salary. A rule that cannot be paid in full is skipped, not part paid.",
  },
  {
    title: "Every movement is recorded",
    body: "Wallet allocations stay internal. Beneficiary payments go to their bank. Both are written to one double-entry ledger.",
  },
];

const controls = [
  {
    title: "Fixed or percentage",
    body: "A rule takes a set amount or a share of your original salary. Mix both in the same plan.",
  },
  {
    title: "One rule per destination",
    body: "Each wallet or beneficiary can hold a single rule, so a destination never gets paid twice by mistake.",
  },
  {
    title: "Skipped, never part paid",
    body: "When the salary cannot cover a rule in full, the rule is skipped and the money stays in your salary account.",
  },
];

const ledgerFacts = [
  {
    title: "Double-entry ledger",
    body: "Every movement posts matching debit and credit entries. Balances are derived from the ledger, not typed over.",
  },
  {
    title: "Corrections as reversals",
    body: "A failed or mistaken movement is reversed with its own entry. Nothing is quietly edited away.",
  },
  {
    title: "Retries cannot pay twice",
    body: "Each salary payment maps to one split execution, and each transfer carries its own idempotency reference.",
  },
  {
    title: "Verification before payout",
    body: "BVN or NIN and a liveness check must pass before any beneficiary transfer or wallet to salary move.",
  },
];

const faqs = [
  {
    question: "When does PaySplit run my split?",
    answer:
      "When a salary credit is confirmed in your PaySplit account, or when you choose Run Now. An expected salary date is only a reminder and never starts a split.",
  },
  {
    question: "What if my salary cannot cover every rule?",
    answer:
      "Rules are checked in priority order. Each rule is either paid in full or skipped, never part paid. Money that is not allocated stays in your salary account.",
  },
  {
    question: "Can a retry pay a transfer twice?",
    answer:
      "No. Each salary payment gets one split execution, and each transfer has its own idempotency reference. A retry checks the transfer status before anything else is sent.",
  },
  {
    question: "What do I need to verify first?",
    answer:
      "A BVN or NIN and a liveness check. You can set up wallets, beneficiaries and draft rules before verification, but no money moves until verification passes.",
  },
  {
    question: "Where do receipts and statements come from?",
    answer:
      "Every movement is written to the double-entry ledger. Transaction history, receipts and CSV or PDF statements are generated from those entries.",
  },
];

export default function Home() {
  return (
    <div className="flex min-h-full flex-col bg-background">
      <header className="sticky top-0 z-40 border-b border-border bg-card/90 backdrop-blur-sm">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-9">
          <BrandLogo />
          <nav aria-label="Main" className="flex items-center gap-1 sm:gap-2">
            <a
              href="#how-it-works"
              className="hidden rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors duration-300 hover:text-foreground md:inline-flex"
            >
              How it works
            </a>
            <a
              href="#rules"
              className="hidden rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors duration-300 hover:text-foreground md:inline-flex"
            >
              Rules
            </a>
            <a
              href="#faq"
              className="hidden rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors duration-300 hover:text-foreground md:inline-flex"
            >
              FAQ
            </a>
            <ButtonLink
              href="/sign-in"
              variant="ghost"
              className="hidden h-9 px-3 sm:inline-flex"
            >
              Sign in
            </ButtonLink>
            <ButtonLink href="/register" className="h-9 px-4">
              Create account
            </ButtonLink>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        <section className="mx-auto grid w-full max-w-6xl gap-10 px-4 pb-16 pt-12 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.02fr)] lg:items-center lg:gap-16 lg:px-9 lg:pb-24 lg:pt-20">
          <div>
            <h1 className="max-w-[680px] font-display text-4xl font-semibold tracking-[-0.03em] text-foreground text-balance sm:text-5xl lg:text-6xl">
              Your salary, split automatically.
            </h1>
            <p className="mt-5 max-w-[560px] text-lg text-muted-foreground text-pretty">
              Route your salary into savings wallets and the people you
              support, every pay day. PaySplit runs your rules when your salary
              is confirmed and records every kobo in one ledger.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <ButtonLink href="/register" size="lg" className="h-11 px-5 text-base">
                Create account
              </ButtonLink>
              <ButtonLink
                href="/sign-in"
                variant="outline"
                size="lg"
                className="h-11 px-5 text-base"
              >
                Sign in
              </ButtonLink>
            </div>
            <p className="mt-5 text-sm text-muted-foreground">
              No card needed to set up your account. Identity verification
              comes before any payout.
            </p>
          </div>

          <div className="flex justify-center lg:justify-end">
            <AllocationPreview />
          </div>
        </section>

        <section className="border-y border-border bg-card">
          <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:px-9 lg:py-24">
            <TaglineReveal text="Your salary arrives. Your rules run. What is left waits in your account." />
          </div>
        </section>

        <section
          id="how-it-works"
          className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6 lg:px-9 lg:py-24"
        >
          <h2 className="font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
            How payday runs
          </h2>
          <p className="mt-3 max-w-[560px] text-base text-muted-foreground text-pretty">
            Three steps, in the same order every month.
          </p>
          <ol className="mt-10 grid gap-10 md:grid-cols-3 md:gap-8">
            {steps.map((step, index) => (
              <li
                key={step.title}
                className="border-t border-border pt-5 md:border-l md:border-t-0 md:pl-6 md:pt-0"
              >
                <span
                  aria-hidden="true"
                  className="text-sm font-semibold text-brand-blue-700 tabular-nums"
                >
                  {index + 1}
                </span>
                <h3 className="mt-2 font-display text-xl font-semibold tracking-[-0.02em] text-foreground">
                  {step.title}
                </h3>
                <p className="mt-2 text-base text-muted-foreground text-pretty">
                  {step.body}
                </p>
              </li>
            ))}
          </ol>
        </section>

        <section
          id="rules"
          className="scroll-mt-20 border-y border-border bg-card"
        >
          <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] lg:items-start lg:gap-16 lg:px-9 lg:py-24">
            <div>
              <h2 className="font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
                Rules run in the order you set them.
              </h2>
              <p className="mt-4 max-w-[560px] text-base text-muted-foreground text-pretty">
                A rule connects one destination to one fixed amount or
                percentage. Priority one is paid first. Rules with the same
                priority run in the order you created them.
              </p>
              <dl className="mt-8 space-y-6">
                {controls.map((control) => (
                  <div key={control.title}>
                    <dt className="text-base font-semibold text-foreground">
                      {control.title}
                    </dt>
                    <dd className="mt-1 max-w-[520px] text-base text-muted-foreground text-pretty">
                      {control.body}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="rounded-2xl border border-border bg-background p-5 sm:p-6">
              <p className="text-xs font-medium text-muted-foreground">
                Your rules for this month
              </p>
              <ol className="mt-3 divide-y divide-border">
                <li className="flex items-center justify-between gap-4 py-3">
                  <span>
                    <span className="block text-sm font-medium text-foreground">
                      Rent wallet
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      Priority 1, 30% of salary
                    </span>
                  </span>
                  <span className="text-sm font-medium text-foreground tabular-nums">
                    30%
                  </span>
                </li>
                <li className="flex items-center justify-between gap-4 py-3">
                  <span>
                    <span className="block text-sm font-medium text-foreground">
                      School fees
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      Priority 2, fixed amount
                    </span>
                  </span>
                  <span className="text-sm font-medium text-foreground tabular-nums">
                    ₦68,500
                  </span>
                </li>
                <li className="flex items-center justify-between gap-4 py-3">
                  <span>
                    <span className="block text-sm font-medium text-foreground">
                      Family support
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      Priority 3, 15% of salary
                    </span>
                  </span>
                  <span className="text-sm font-medium text-foreground tabular-nums">
                    15%
                  </span>
                </li>
              </ol>
              <p className="mt-3 text-xs text-muted-foreground">
                Percentages apply to the original confirmed salary.
              </p>
            </div>
          </div>
        </section>

        <section className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:px-9 lg:py-24">
          <h2 className="max-w-[680px] font-display text-3xl font-semibold tracking-[-0.03em] text-foreground text-balance sm:text-4xl">
            Wallets for goals. Beneficiaries for people.
          </h2>
          <div className="mt-10 grid gap-10 md:grid-cols-2 md:gap-16">
            <div>
              <h3 className="font-display text-xl font-semibold tracking-[-0.02em] text-foreground">
                Wallets
              </h3>
              <p className="mt-2 text-base text-muted-foreground text-pretty">
                Create a wallet for rent, savings or an emergency fund and set
                an optional target. Move money between the wallet and your
                salary account whenever you choose.
              </p>
            </div>
            <div>
              <h3 className="font-display text-xl font-semibold tracking-[-0.02em] text-foreground">
                Beneficiaries
              </h3>
              <p className="mt-2 text-base text-muted-foreground text-pretty">
                Add a bank account, confirm the name returned by the account
                lookup, then link a rule. Each transfer shows whether it is
                pending, completed or failed, and why.
              </p>
            </div>
          </div>
        </section>

        <section className="bg-brand-blue-850 text-white">
          <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:px-9 lg:py-24">
            <h2 className="font-display text-3xl font-semibold tracking-[-0.03em] text-balance sm:text-4xl">
              Every kobo has a trail.
            </h2>
            <p className="mt-4 max-w-[620px] text-base text-brand-blue-100 text-pretty">
              Salary splitting is money movement, so PaySplit keeps the
              accounting plain and the controls on the server.
            </p>
            <dl className="mt-10 grid gap-x-12 gap-y-8 sm:grid-cols-2">
              {ledgerFacts.map((fact) => (
                <div
                  key={fact.title}
                  className="border-t border-white/20 pt-4"
                >
                  <dt className="font-display text-lg font-semibold tracking-[-0.01em] text-white">
                    {fact.title}
                  </dt>
                  <dd className="mt-1.5 text-sm text-brand-blue-100 text-pretty">
                    {fact.body}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section
          id="faq"
          className="scroll-mt-20 border-b border-border bg-card"
        >
          <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:px-9 lg:py-24">
            <h2 className="font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
              Questions to ask before payday
            </h2>
            <dl className="mt-8 divide-y divide-border border-t border-border">
              {faqs.map((faq) => (
                <div
                  key={faq.question}
                  className="grid gap-2 py-6 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] md:gap-10"
                >
                  <dt className="font-display text-lg font-medium tracking-[-0.01em] text-foreground">
                    {faq.question}
                  </dt>
                  <dd className="text-base text-muted-foreground text-pretty">
                    {faq.answer}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:px-9 lg:py-24">
          <div className="flex flex-col gap-6 rounded-2xl border border-border bg-card p-8 sm:p-10 lg:flex-row lg:items-center lg:justify-between lg:gap-10">
            <div>
              <h2 className="max-w-[520px] font-display text-3xl font-semibold tracking-[-0.03em] text-foreground text-balance">
                Set up your first rule before the next payday.
              </h2>
              <p className="mt-2 max-w-[520px] text-base text-muted-foreground text-pretty">
                Create a wallet, add a beneficiary or draft a rule now.
                Verification unlocks the first payout.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-3">
              <ButtonLink href="/register" size="lg" className="h-11 px-5 text-base">
                Create account
              </ButtonLink>
              <ButtonLink
                href="/sign-in"
                variant="outline"
                size="lg"
                className="h-11 px-5 text-base"
              >
                Sign in
              </ButtonLink>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-9">
          <div className="flex items-center gap-3">
            <BrandLogo />
            <p className="text-sm text-muted-foreground">
              Salary splitting for Nigerian workers.
            </p>
          </div>
          <nav aria-label="Footer" className="flex items-center gap-5">
            <a
              href="#how-it-works"
              className="text-sm text-muted-foreground transition-colors duration-300 hover:text-foreground"
            >
              How it works
            </a>
            <a
              href="#faq"
              className="text-sm text-muted-foreground transition-colors duration-300 hover:text-foreground"
            >
              FAQ
            </a>
            <a
              href="/sign-in"
              className="text-sm text-muted-foreground transition-colors duration-300 hover:text-foreground"
            >
              Sign in
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
