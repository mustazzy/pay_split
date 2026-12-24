import { formatMinorUnits } from "@/lib/format/money";
import { formatTimestamp } from "@/lib/format/date";
import {
  SPLIT_ALLOCATION_STATUS_LABELS,
  SPLIT_EXECUTION_STATUS_LABELS,
  SPLIT_EXECUTION_TRIGGER_LABELS,
} from "@/lib/splits/display";
import type { SplitExecutionDetailView } from "@/lib/splits/view-types";
import { settingsCardClass } from "@/lib/ui/surfaces";
import { AdminStatusBadge } from "./admin-status-badge";

function statusTone(status: SplitExecutionDetailView["status"]) {
  switch (status) {
    case "successful":
      return "success" as const;
    case "failed":
      return "danger" as const;
    case "pending":
    case "processing":
    case "partially_completed":
      return "warning" as const;
    default:
      return "neutral" as const;
  }
}

export function SplitBreakdown({
  execution,
}: {
  execution: SplitExecutionDetailView;
}) {
  const headingId = `split-breakdown-${execution.id}`;
  return (
    <section
      aria-labelledby={headingId}
      className={settingsCardClass}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[0.8125rem] font-medium text-muted-foreground">
            Split execution
          </p>
          <h2
            id={headingId}
            className="mt-1 font-display text-xl font-semibold tracking-[-0.02em] text-foreground"
          >
            {SPLIT_EXECUTION_TRIGGER_LABELS[execution.trigger]} breakdown
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {execution.reference} · {formatTimestamp(execution.createdAt)}
          </p>
        </div>
        <AdminStatusBadge tone={statusTone(execution.status)}>
          {SPLIT_EXECUTION_STATUS_LABELS[execution.status]}
        </AdminStatusBadge>
      </div>

      {execution.failureReason ? (
        <p
          role="alert"
          className="mt-4 rounded-xl border border-destructive/20 bg-destructive/[0.06] px-3.5 py-3 text-sm text-destructive"
        >
          {execution.failureReason}
        </p>
      ) : null}

      <dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-border bg-secondary/35 p-3">
          <dt className="text-xs text-muted-foreground">Salary amount</dt>
          <dd className="mt-1 font-medium text-foreground">
            {formatMinorUnits(execution.sourceAmountMinor, execution.currency)}
          </dd>
        </div>
        <div className="rounded-xl border border-border bg-secondary/35 p-3">
          <dt className="text-xs text-muted-foreground">Allocated to wallets</dt>
          <dd className="mt-1 font-medium text-foreground">
            {formatMinorUnits(
              execution.allocatedWalletMinor,
              execution.currency,
            )}
          </dd>
        </div>
        <div className="rounded-xl border border-border bg-secondary/35 p-3">
          <dt className="text-xs text-muted-foreground">
            Allocated to beneficiaries
          </dt>
          <dd className="mt-1 font-medium text-foreground">
            {formatMinorUnits(
              execution.allocatedBeneficiaryMinor,
              execution.currency,
            )}
          </dd>
        </div>
        <div className="rounded-xl border border-border bg-secondary/35 p-3">
          <dt className="text-xs text-muted-foreground">Skipped</dt>
          <dd className="mt-1 font-medium text-foreground">
            {formatMinorUnits(execution.skippedMinor, execution.currency)}
          </dd>
        </div>
        <div className="rounded-xl border border-border bg-secondary/35 p-3">
          <dt className="text-xs text-muted-foreground">Remainder</dt>
          <dd className="mt-1 font-medium text-foreground">
            {formatMinorUnits(execution.remainderMinor, execution.currency)}
          </dd>
        </div>
      </dl>

      {execution.allocations.length === 0 ? (
        <p className="mt-5 text-sm text-muted-foreground">
          No split allocations were recorded for this execution.
        </p>
      ) : (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[44rem] border-collapse text-left text-sm">
            <caption className="sr-only">
              Split allocations by rule, priority and outcome
            </caption>
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-medium">Priority</th>
                <th scope="col" className="py-2 pr-3 font-medium">Rule</th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Destination
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Requested
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Allocated
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">Status</th>
                <th scope="col" className="py-2 font-medium">Reason</th>
              </tr>
            </thead>
            <tbody>
              {execution.allocations.map((allocation) => (
                <tr
                  key={allocation.id}
                  className="border-b border-border/60 align-top last:border-b-0"
                >
                  <td className="py-2.5 pr-3 text-muted-foreground">
                    {allocation.priority}
                  </td>
                  <td className="py-2.5 pr-3 font-medium text-foreground">
                    {allocation.ruleName}
                  </td>
                  <td className="py-2.5 pr-3 text-foreground">
                    {allocation.destinationName}
                    <span className="block text-xs text-muted-foreground">
                      {allocation.destinationType === "wallet"
                        ? "Wallet"
                        : "Beneficiary"}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-foreground">
                    {formatMinorUnits(
                      allocation.requestedMinor,
                      execution.currency,
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-foreground">
                    {formatMinorUnits(
                      allocation.allocatedMinor,
                      execution.currency,
                    )}
                  </td>
                  <td className="py-2.5 pr-3">
                    <AdminStatusBadge
                      tone={
                        allocation.status === "succeeded"
                          ? "success"
                          : allocation.status === "skipped"
                            ? "neutral"
                            : allocation.status === "failed" ||
                                allocation.status === "reversed"
                              ? "danger"
                              : "warning"
                      }
                    >
                      {SPLIT_ALLOCATION_STATUS_LABELS[allocation.status]}
                    </AdminStatusBadge>
                  </td>
                  <td className="py-2.5 text-xs text-muted-foreground">
                    {allocation.reason ??
                      (allocation.skipReason
                        ? allocation.skipReason.replaceAll("_", " ")
                        : "—")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
