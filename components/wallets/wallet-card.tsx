import Link from "next/link";
import { ArrowUpRight, Link2 } from "lucide-react";
import { StatusBadge, type StatusBadgeTone } from "@/components/dashboard/status-badge";
import { formatMinorUnits } from "@/lib/format/money";
import {
  RULE_STATUS_LABELS,
  walletCategoryLabel,
} from "@/lib/wallets/display";
import type { WalletLinkedRuleView, WalletSummaryView } from "@/lib/wallets/view-types";
import type { RuleStatus } from "@/lib/split-rules/validation";
import { WalletCategoryIcon } from "./wallet-category-icon";

function ruleStatusTone(status: RuleStatus): StatusBadgeTone {
  switch (status) {
    case "active":
      return "success";
    case "paused":
      return "warning";
    case "draft":
      return "neutral";
  }
}

function TargetProgress({ wallet }: { wallet: WalletSummaryView }) {
  if (!wallet.targetProgress || wallet.targetAmountMinor === null) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-secondary/20 px-3.5 py-3">
        <p className="text-[0.75rem] font-medium text-foreground">
          No target set
        </p>
        <p className="mt-0.5 text-[0.75rem] leading-relaxed text-muted-foreground">
          Open this wallet to add a savings target.
        </p>
      </div>
    );
  }

  const progress = wallet.targetProgress;
  const visualPercent = Math.min(100, Math.max(0, Math.round(progress.percentComplete)));
  const percentLabel =
    Number.isInteger(progress.percentComplete)
      ? String(progress.percentComplete)
      : progress.percentComplete.toFixed(1);

  return (
    <div>
      <div className="flex items-center justify-between gap-3 text-[0.75rem] text-muted-foreground">
        <span>
          Target {formatMinorUnits(progress.targetAmountMinor, wallet.currency)}
        </span>
        <span className="font-medium tabular-nums text-foreground">
          {percentLabel}%
        </span>
      </div>
      <div
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-gray-200"
        role="progressbar"
        aria-label={`${wallet.name} target progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={visualPercent}
      >
        <div
          className="h-full rounded-full bg-primary"
          style={{ width: `${visualPercent}%` }}
        />
      </div>
      <p className="mt-1.5 text-[0.75rem] text-muted-foreground">
        {progress.remainingAmountMinor === 0
          ? "Target reached"
          : `${formatMinorUnits(progress.remainingAmountMinor, wallet.currency)} left`}
      </p>
    </div>
  );
}

function LinkedRuleSummary({ rule }: { rule: WalletLinkedRuleView | null }) {
  if (!rule) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Link2 className="size-3.5 shrink-0" aria-hidden="true" />
        No split rule linked
      </span>
    );
  }
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <Link2 className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">Split rule: {rule.name}</span>
      <StatusBadge tone={ruleStatusTone(rule.status)}>
        {RULE_STATUS_LABELS[rule.status]}
      </StatusBadge>
    </span>
  );
}

export function WalletCard({ wallet }: { wallet: WalletSummaryView }) {
  return (
    <Link
      href={`/wallets/${wallet.id}`}
      className="group flex h-full flex-col rounded-[1.25rem] border border-border bg-card p-5 transition-colors hover:border-brand-blue-200 hover:bg-brand-blue-50/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <WalletCategoryIcon category={wallet.category} />
        </span>
        <span className="inline-flex items-center gap-1 text-[0.75rem] font-medium text-primary">
          View wallet
          <ArrowUpRight
            className="size-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
            aria-hidden="true"
          />
        </span>
      </div>

      <p className="mt-4 text-[0.75rem] font-medium text-muted-foreground">
        {walletCategoryLabel(wallet.category)}
      </p>
      <h3 className="mt-1 font-display text-lg leading-snug font-semibold tracking-[-0.02em] text-foreground">
        {wallet.name}
      </h3>

      <div className="mt-4">
        <p className="text-[0.75rem] text-muted-foreground">Available balance</p>
        <p className="mt-1 font-display text-[1.65rem] leading-none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
          {formatMinorUnits(wallet.balance.availableBalanceMinor, wallet.currency)}
        </p>
        {wallet.balance.pendingHoldMinor > 0 ? (
          <p className="mt-1.5 text-[0.75rem] text-muted-foreground">
            {formatMinorUnits(wallet.balance.pendingHoldMinor, wallet.currency)} on hold
          </p>
        ) : null}
      </div>

      <div className="mt-4">
        <TargetProgress wallet={wallet} />
      </div>

      <div className="mt-auto pt-4">
        <div className="border-t border-border/70 pt-4 text-[0.8125rem] text-muted-foreground">
          <LinkedRuleSummary rule={wallet.linkedRule} />
        </div>
      </div>
    </Link>
  );
}
