import {
  ArrowDownToLine,
  Landmark,
  PieChart,
  Wallet,
} from "lucide-react";
import { formatDateOnly } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import { cn } from "@/lib/utils";
import type {
  DashboardExpectedDatesView,
  DashboardSummaryView,
} from "@/lib/dashboard/view-types";

function SummaryCard({
  title,
  icon,
  highlighted = false,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  highlighted?: boolean;
  children: React.ReactNode;
}) {
  return (
    <article
      className={cn(
        "rounded-[1.25rem] border p-5 sm:p-6",
        highlighted
          ? "border-brand-blue-100 bg-brand-blue-50"
          : "border-border bg-card",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-[0.8125rem] font-medium text-muted-foreground">
          {title}
        </h3>
        <span
          className={cn(
            "inline-flex size-9 shrink-0 items-center justify-center rounded-xl",
            highlighted
              ? "bg-card text-primary"
              : "bg-secondary text-secondary-foreground",
          )}
        >
          {icon}
        </span>
      </div>
      {children}
    </article>
  );
}

export function DashboardSummaryCards({
  summary,
  expectedDates,
}: {
  summary: DashboardSummaryView;
  expectedDates: DashboardExpectedDatesView;
}) {
  const walletLabel =
    summary.walletCount === 1
      ? "Available across 1 wallet."
      : `Available across ${summary.walletCount} wallets.`;

  return (
    <section aria-labelledby="dashboard-summary-heading">
      <h2 id="dashboard-summary-heading" className="sr-only">
        Financial summary
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard
          title="Salary received"
          icon={<ArrowDownToLine className="size-[18px]" aria-hidden="true" />}
        >
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-secondary px-2.5 py-1 text-[0.72rem] font-medium text-secondary-foreground">
              This month
            </span>
            <span className="text-[0.8125rem] font-medium text-muted-foreground">
              {summary.periodLabel}
            </span>
          </div>
          {summary.hasConfirmedSalary ? (
            <p className="mt-3 font-display text-[1.85rem] leading-none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
              {formatMinorUnits(
                summary.salaryReceivedThisPeriodMinor,
                summary.currency,
              )}
            </p>
          ) : (
            <p className="mt-3 text-base leading-snug font-semibold text-foreground">
              {expectedDates.nextExpectedSalaryDate
                ? "Salary expected but not received"
                : "No salary received yet"}
            </p>
          )}
          {!summary.hasConfirmedSalary ? (
            <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
              {expectedDates.nextExpectedSalaryDate
                ? `Expected on ${formatDateOnly(expectedDates.nextExpectedSalaryDate)} (expected, not confirmed).`
                : "Set your expected payday to see when salary is expected."}
            </p>
          ) : summary.salaryReceivedThisPeriodMinor === 0 ? (
            <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
              No salary received in {summary.periodLabel} yet.
            </p>
          ) : (
            <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
              Confirmed salary credited to your salary account.
            </p>
          )}
        </SummaryCard>

        <SummaryCard
          title="Successfully allocated"
          icon={<PieChart className="size-[18px]" aria-hidden="true" />}
        >
          <p className="mt-3 font-display text-[1.85rem] leading-none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
            {formatMinorUnits(
              summary.totalSuccessfullyAllocatedMinor,
              summary.currency,
            )}
          </p>
          <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
            {summary.totalSuccessfullyAllocatedMinor > 0
              ? "Confirmed wallet and beneficiary allocations."
              : "No successful allocations yet."}
          </p>
        </SummaryCard>

        <SummaryCard
          title="Total wallet balance"
          icon={<Wallet className="size-[18px]" aria-hidden="true" />}
        >
          <p className="mt-3 font-display text-[1.85rem] leading-none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
            {formatMinorUnits(summary.totalWalletBalanceMinor, summary.currency)}
          </p>
          <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
            {summary.walletCount === 0 ? "No wallets yet." : walletLabel}
          </p>
        </SummaryCard>

        <SummaryCard
          title="Salary remaining"
          icon={<Landmark className="size-[18px]" aria-hidden="true" />}
          highlighted
        >
          <p className="mt-3 font-display text-[1.85rem] leading-none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
            {formatMinorUnits(summary.salaryRemainingMinor, summary.currency)}
          </p>
          <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Available in your salary collection account.
          </p>
          {summary.salaryPendingHoldMinor > 0 ? (
            <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
              {formatMinorUnits(
                summary.salaryPendingHoldMinor,
                summary.currency,
              )}{" "}
              on hold for pending transfers.
            </p>
          ) : null}
        </SummaryCard>
      </div>
    </section>
  );
}
