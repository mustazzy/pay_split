import { ArrowDownLeft, ArrowUpRight, History } from "lucide-react";
import {
  StatusBadge,
  type StatusBadgeTone,
} from "@/components/dashboard/status-badge";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import {
  walletActivityStatusLabel,
  walletActivityTypeLabel,
} from "@/lib/wallets/display";
import type { WalletActivityView } from "@/lib/wallets/view-types";
import { cn } from "@/lib/utils";

function statusTone(status: string): StatusBadgeTone {
  switch (status) {
    case "succeeded":
      return "success";
    case "pending":
    case "processing":
      return "warning";
    case "failed":
      return "danger";
    case "reversed":
      return "neutral";
    default:
      return "info";
  }
}

function ActivityRow({ activity }: { activity: WalletActivityView }) {
  const isCredit = activity.direction === "credit";
  const amountPrefix = isCredit ? "+" : "−";
  const muted = activity.status === "failed" || activity.status === "reversed";

  return (
    <li className="flex items-start gap-3 py-3.5 first:pt-0 last:pb-0">
      <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
        {isCredit ? (
          <ArrowDownLeft className="size-[17px]" aria-hidden="true" />
        ) : (
          <ArrowUpRight className="size-[17px]" aria-hidden="true" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground">
          {walletActivityTypeLabel(activity.type)}
        </p>
        <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted-foreground">
          {activity.description ??
            (isCredit
              ? "Money moved into this wallet."
              : "Money moved out of this wallet.")}
        </p>
        <p className="mt-1 text-[0.75rem] tabular-nums text-muted-foreground">
          {formatTimestamp(activity.createdAt)}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <p
          className={cn(
            "text-sm font-semibold tabular-nums",
            muted ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {amountPrefix}
          {formatMinorUnits(activity.amountMinor, activity.currency)}
        </p>
        <StatusBadge tone={statusTone(activity.status)}>
          {walletActivityStatusLabel(activity.status)}
        </StatusBadge>
      </div>
    </li>
  );
}

export function WalletActivityCard({
  activity,
}: {
  activity: WalletActivityView[];
}) {
  return (
    <section
      aria-labelledby="wallet-activity-heading"
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="wallet-activity-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Activity
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Allocations and moves recorded in your ledger for this wallet.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <History className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      {activity.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-secondary/25 px-5 py-7 text-center">
          <p className="text-sm font-semibold text-foreground">
            No wallet activity yet
          </p>
          <p className="mx-auto mt-1 max-w-sm text-[0.8125rem] leading-relaxed text-muted-foreground">
            When a split rule allocates salary to this wallet, each movement
            will appear here with its status.
          </p>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-border/70">
          {activity.map((item) => (
            <ActivityRow key={entryKey(item)} activity={item} />
          ))}
        </ul>
      )}
    </section>
  );
}

function entryKey(activity: WalletActivityView): string {
  return `${activity.transactionId}:${activity.direction}:${activity.amountMinor}`;
}
