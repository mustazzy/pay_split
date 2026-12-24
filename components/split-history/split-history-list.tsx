import Link from "next/link";
import { ArrowUpRight, ListChecks } from "lucide-react";
import { StatusBadge, type StatusBadgeTone } from "@/components/dashboard/status-badge";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import {
  SPLIT_EXECUTION_STATUS_LABELS,
  SPLIT_EXECUTION_TRIGGER_LABELS,
  splitExecutionFailureLabel,
  splitExecutionStatusGuidance,
} from "@/lib/splits/display";
import type {
  SplitExecutionListView,
  SplitExecutionStatus,
  SplitExecutionSummaryView,
  SplitExecutionTrigger,
} from "@/lib/splits/view-types";
import { cn } from "@/lib/utils";

export const SPLIT_HISTORY_PAGE_SIZE = 10;

export type SplitHistoryStatusFilter = "all" | SplitExecutionStatus;
export type SplitHistoryTriggerFilter = "all" | SplitExecutionTrigger;

export const SPLIT_HISTORY_STATUS_FILTERS: ReadonlyArray<{
  key: SplitHistoryStatusFilter;
  label: string;
}> = [
  { key: "all", label: "All" },
  { key: "successful", label: "Completed" },
  { key: "partially_completed", label: "Partially completed" },
  { key: "pending", label: "Pending" },
  { key: "processing", label: "Processing" },
  { key: "failed", label: "Failed" },
];

export const SPLIT_HISTORY_TRIGGER_FILTERS: ReadonlyArray<{
  key: SplitHistoryTriggerFilter;
  label: string;
}> = [
  { key: "all", label: "All" },
  { key: "automatic", label: "Automatic" },
  { key: "manual", label: "Run Now" },
  { key: "admin", label: "Admin pay-in" },
];

function executionStatusTone(status: SplitExecutionStatus): StatusBadgeTone {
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

function historyHref({
  status,
  trigger,
  offset,
}: {
  status: SplitHistoryStatusFilter;
  trigger: SplitHistoryTriggerFilter;
  offset: number;
}): string {
  const params = new URLSearchParams();
  if (status !== "all") params.set("status", status);
  if (trigger !== "all") params.set("trigger", trigger);
  if (offset > 0) params.set("offset", String(offset));
  const query = params.toString();
  return query ? `/split/history?${query}` : "/split/history";
}

function FilterGroup<T extends string>({
  label,
  options,
  selected,
  hrefFor,
}: {
  label: string;
  options: ReadonlyArray<{ key: T; label: string }>;
  selected: T;
  hrefFor: (key: T) => string;
}) {
  return (
    <nav aria-label={`Filter by ${label.toLowerCase()}`}>
      <p className="text-[0.75rem] font-medium text-muted-foreground">
        {label}
      </p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {options.map((option) => {
          const active = option.key === selected;
          return (
            <li key={option.key}>
              <Link
                href={hrefFor(option.key)}
                aria-current={active ? "true" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-xl px-3.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  active
                    ? "bg-secondary text-secondary-foreground"
                    : "text-foreground/80 hover:bg-muted hover:text-foreground",
                )}
              >
                {option.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function ExecutionRow({ execution }: { execution: SplitExecutionSummaryView }) {
  const titleId = `split-execution-${execution.id}-title`;
  const title = `${SPLIT_EXECUTION_TRIGGER_LABELS[execution.trigger]} split`;
  const timestamp = formatTimestamp(execution.createdAt);
  const failureLabel = splitExecutionFailureLabel(execution.failureReason);
  const guidance = splitExecutionStatusGuidance(execution.status);

  return (
    <li className="py-5 first:pt-0 last:pb-0">
      <article aria-labelledby={titleId}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id={titleId}
                className="font-display text-lg leading-snug font-semibold tracking-[-0.02em] text-foreground"
              >
                {title}
              </h2>
              <StatusBadge tone={executionStatusTone(execution.status)}>
                {SPLIT_EXECUTION_STATUS_LABELS[execution.status]}
              </StatusBadge>
            </div>
            <p className="mt-1.5 text-[0.8125rem] tabular-nums text-muted-foreground">
              {timestamp}
            </p>
            <p className="mt-0.5 text-[0.75rem] break-all text-muted-foreground">
              Ref {execution.reference}
            </p>
          </div>
          <ButtonLink
            href={`/split/history/${execution.id}`}
            variant="outline"
            aria-label={`View breakdown for ${title.toLowerCase()} on ${timestamp}`}
            className="h-11 rounded-xl px-4"
          >
            View breakdown
            <ArrowUpRight aria-hidden="true" />
          </ButtonLink>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-[0.8125rem] sm:grid-cols-4">
          <div>
            <dt className="text-muted-foreground">Salary used</dt>
            <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
              {formatMinorUnits(
                execution.sourceAmountMinor,
                execution.currency,
              )}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">To wallets</dt>
            <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
              {formatMinorUnits(
                execution.allocatedWalletMinor,
                execution.currency,
              )}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">To beneficiaries</dt>
            <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
              {formatMinorUnits(
                execution.allocatedBeneficiaryMinor,
                execution.currency,
              )}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Remaining salary</dt>
            <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
              {formatMinorUnits(execution.remainderMinor, execution.currency)}
            </dd>
          </div>
        </dl>

        {execution.skippedMinor > 0 || execution.pendingMinor > 0 ? (
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[0.75rem] text-muted-foreground">
            {execution.skippedMinor > 0 ? (
              <span>
                Skipped:{" "}
                <span className="font-medium tabular-nums text-foreground">
                  {formatMinorUnits(
                    execution.skippedMinor,
                    execution.currency,
                  )}
                </span>
              </span>
            ) : null}
            {execution.pendingMinor > 0 ? (
              <span>
                Pending:{" "}
                <span className="font-medium tabular-nums text-foreground">
                  {formatMinorUnits(
                    execution.pendingMinor,
                    execution.currency,
                  )}
                </span>
              </span>
            ) : null}
          </p>
        ) : null}

        {failureLabel ? (
          <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
            {failureLabel}
          </p>
        ) : null}
        {guidance ? (
          <p className="mt-1.5 text-[0.8125rem] leading-relaxed text-muted-foreground">
            {guidance}
          </p>
        ) : null}
      </article>
    </li>
  );
}

export function SplitHistoryList({
  history,
  status,
  trigger,
}: {
  history: SplitExecutionListView;
  status: SplitHistoryStatusFilter;
  trigger: SplitHistoryTriggerFilter;
}) {
  const { executions, pagination } = history;
  const filtersActive = status !== "all" || trigger !== "all";
  const offset = pagination.offset;
  const limit = pagination.limit;
  const total = pagination.total;
  const currentPage = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const firstResult = total === 0 ? 0 : Math.min(offset + 1, total);
  const lastResult = Math.min(offset + executions.length, total);
  const previousOffset = Math.max(0, offset - limit);
  const nextOffset = offset + limit;

  return (
    <div className="max-w-6xl">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-muted-foreground">Split</p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
            Split history
          </h1>
          <p className="mt-3 max-w-xl text-[0.95rem] leading-relaxed text-muted-foreground">
            Review every salary split, how much went to wallets and
            beneficiaries, and what stayed in your salary account.
          </p>
        </div>
        <ButtonLink
          href="/split"
          variant="outline"
          className="h-12 rounded-xl px-5 text-[0.95rem]"
        >
          <ListChecks aria-hidden="true" />
          Split rules
        </ButtonLink>
      </header>

      <section
        aria-label="Filter split history"
        className="mt-6 rounded-[1.25rem] border border-border bg-card p-4 sm:p-5"
      >
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <FilterGroup
            label="Status"
            options={SPLIT_HISTORY_STATUS_FILTERS}
            selected={status}
            hrefFor={(nextStatus) =>
              historyHref({ status: nextStatus, trigger, offset: 0 })
            }
          />
          <FilterGroup
            label="Trigger"
            options={SPLIT_HISTORY_TRIGGER_FILTERS}
            selected={trigger}
            hrefFor={(nextTrigger) =>
              historyHref({ status, trigger: nextTrigger, offset: 0 })
            }
          />
        </div>
      </section>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <p
          role="status"
          className="text-[0.8125rem] text-muted-foreground"
        >
          {total === 0
            ? "No split executions found"
            : `Showing ${firstResult} to ${lastResult} of ${total} ${
                total === 1 ? "execution" : "executions"
              }`}
        </p>
        {filtersActive ? (
          <Link
            href="/split/history"
            className="inline-flex min-h-11 items-center rounded-lg px-2 text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Clear filters
          </Link>
        ) : null}
      </div>

      <section
        aria-labelledby="split-history-results-heading"
        className="mt-3 rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
      >
        <h2 id="split-history-results-heading" className="sr-only">
          Split executions
        </h2>
        {executions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-secondary/25 px-5 py-9 text-center">
            <span className="mx-auto inline-flex size-12 items-center justify-center rounded-xl bg-card text-primary">
              <ListChecks className="size-5" aria-hidden="true" />
            </span>
            <h3 className="mt-4 font-display text-xl font-semibold tracking-[-0.02em] text-foreground">
              {filtersActive
                ? "No executions match these filters"
                : total > 0
                  ? "No executions on this page"
                  : "No split history yet"}
            </h3>
            <p className="mx-auto mt-2 max-w-md text-[0.95rem] leading-relaxed text-muted-foreground">
              {filtersActive
                ? "Try a different status or trigger, or clear the filters to see all split history."
                : total > 0
                  ? "This page is past the end of your split history. Return to the latest executions."
                  : "When salary is split automatically or you run a split, each execution will appear here with its full breakdown."}
            </p>
            {filtersActive ? (
              <ButtonLink
                href="/split/history"
                className="mt-6 h-11 rounded-xl px-5 font-semibold"
              >
                Clear filters
              </ButtonLink>
            ) : total > 0 ? (
              <ButtonLink
                href="/split/history"
                className="mt-6 h-11 rounded-xl px-5 font-semibold"
              >
                Back to latest executions
              </ButtonLink>
            ) : (
              <ButtonLink
                href="/split"
                className="mt-6 h-11 rounded-xl px-5 font-semibold"
              >
                Set up split rules
              </ButtonLink>
            )}
          </div>
        ) : (
          <ol className="divide-y divide-border/70">
            {executions.map((execution) => (
              <ExecutionRow key={execution.id} execution={execution} />
            ))}
          </ol>
        )}
      </section>

      {total > 0 ? (
        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[0.8125rem] tabular-nums text-muted-foreground">
            Page {currentPage} of {totalPages}
          </p>
          <nav aria-label="Split history pages" className="flex gap-2">
            {offset > 0 ? (
              <ButtonLink
                href={historyHref({
                  status,
                  trigger,
                  offset: previousOffset,
                })}
                variant="outline"
                className="h-11 rounded-xl px-4"
              >
                Previous
              </ButtonLink>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled
                className="h-11 rounded-xl px-4"
              >
                Previous
              </Button>
            )}
            {pagination.hasMore ? (
              <ButtonLink
                href={historyHref({
                  status,
                  trigger,
                  offset: nextOffset,
                })}
                variant="outline"
                className="h-11 rounded-xl px-4"
              >
                Next
              </ButtonLink>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled
                className="h-11 rounded-xl px-4"
              >
                Next
              </Button>
            )}
          </nav>
        </div>
      ) : null}
    </div>
  );
}
