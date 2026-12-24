import Link from "next/link";
import { ArrowUpRight, PieChart } from "lucide-react";
import { ButtonLink } from "@/components/ui/button-link";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import type {
  DashboardSplitActivityView,
  DashboardSplitStatus,
} from "@/lib/dashboard/view-types";
import { StatusBadge, type StatusBadgeTone } from "./status-badge";

const cardClass =
  "rounded-[1.25rem] border border-border bg-card p-5 sm:p-6";

function splitTone(status: DashboardSplitStatus): StatusBadgeTone {
  switch (status) {
    case "successful":
      return "success";
    case "failed":
      return "danger";
    case "pending":
    case "processing":
    case "partially_completed":
      return "warning";
  }
}

function splitCopy(activity: DashboardSplitActivityView): string {
  switch (activity.status) {
    case "pending":
      return activity.pendingMinor > 0
        ? `${formatMinorUnits(activity.pendingMinor, activity.currency)} is waiting for transfers to settle.`
        : "Waiting for processing to finish.";
    case "processing":
      return "Transfers are being processed.";
    case "successful":
      return "All active rules were funded.";
    case "partially_completed":
      return "Some rules were skipped or a transfer did not complete. Open split history for details.";
    case "failed":
      return "This split did not complete. Open split history for details.";
  }
}

export function SplitActivityCard({
  activity,
}: {
  activity: DashboardSplitActivityView[];
}) {
  return (
    <section aria-labelledby="split-activity-heading" className={cardClass}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="split-activity-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Recent split activity
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Each salary split shows its recorded outcome and pending items.
          </p>
        </div>
        <Link
          href="/split/history"
          className="inline-flex min-h-11 items-center rounded-lg px-2 text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          View split history
        </Link>
      </div>

      {activity.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-secondary/25 px-5 py-7 text-center">
          <span className="mx-auto inline-flex size-10 items-center justify-center rounded-xl bg-card text-muted-foreground">
            <PieChart className="size-[18px]" aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-semibold text-foreground">
            No split activity yet
          </p>
          <p className="mx-auto mt-1 max-w-sm text-[0.8125rem] leading-relaxed text-muted-foreground">
            When salary is received or you run a split, each execution will
            appear here with its status.
          </p>
          <ButtonLink
            href="/split"
            variant="outline"
            className="mt-4 h-11 rounded-xl px-4"
          >
            Set up split rules
          </ButtonLink>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-border/70">
          {activity.map((item) => (
            <li key={item.id} className="py-4 first:pt-1 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">
                    {item.triggerLabel} split
                  </p>
                  <p className="mt-1 text-[0.8125rem] tabular-nums text-muted-foreground">
                    {formatTimestamp(item.createdAt)}
                  </p>
                </div>
                <StatusBadge tone={splitTone(item.status)}>
                  {item.statusLabel}
                </StatusBadge>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[0.8125rem] sm:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">Salary</dt>
                  <dd className="mt-0.5 font-medium tabular-nums text-foreground">
                    {formatMinorUnits(item.sourceAmountMinor, item.currency)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Allocated</dt>
                  <dd className="mt-0.5 font-medium tabular-nums text-foreground">
                    {formatMinorUnits(item.totalAllocatedMinor, item.currency)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Remainder</dt>
                  <dd className="mt-0.5 font-medium tabular-nums text-foreground">
                    {formatMinorUnits(item.remainderMinor, item.currency)}
                  </dd>
                </div>
              </dl>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
                  {splitCopy(item)}
                </p>
                <Link
                  href={`/split/history/${item.id}`}
                  aria-label={`View breakdown for ${item.triggerLabel} split on ${formatTimestamp(item.createdAt)}`}
                  className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  View breakdown
                  <ArrowUpRight className="size-3.5" aria-hidden="true" />
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
