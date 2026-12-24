import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  Clock3,
  Landmark,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Split,
  Wallet,
  XCircle,
} from "lucide-react";
import { StatusBadge, type StatusBadgeTone } from "@/components/dashboard/status-badge";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import {
  SPLIT_ALLOCATION_STATUS_LABELS,
  SPLIT_EXECUTION_STATUS_LABELS,
  SPLIT_TRANSACTION_STATUS_LABELS,
  SPLIT_TRANSACTION_TYPE_LABELS,
  SPLIT_TRANSFER_STATUS_LABELS,
  splitAllocationReasonLabel,
  splitDestinationLabel,
  splitExecutionFailureLabel,
  splitExecutionStatusGuidance,
  splitMethodSummary,
  splitReceiptHref,
  splitSkipReasonLabel,
  splitTransactionHref,
  splitTransferStatusGuidance,
  splitTriggerTitle,
} from "@/lib/splits/display";
import type {
  SplitAllocationDetailView,
  SplitAllocationStatus,
  SplitExecutionDetailView,
  SplitExecutionStatus,
  SplitLedgerTransactionStatus,
  SplitLinkedTransactionView,
  SplitReceiptView,
  SplitTransferStatus,
} from "@/lib/splits/view-types";
import { cn } from "@/lib/utils";

type BadgeStatus =
  | SplitExecutionStatus
  | SplitAllocationStatus
  | SplitTransferStatus
  | SplitLedgerTransactionStatus;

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

function allocationStatusTone(status: SplitAllocationStatus): StatusBadgeTone {
  switch (status) {
    case "succeeded":
      return "success";
    case "failed":
      return "danger";
    case "pending":
    case "processing":
      return "warning";
    case "skipped":
    case "reversed":
      return "neutral";
  }
}

function transferStatusTone(status: SplitTransferStatus): StatusBadgeTone {
  switch (status) {
    case "succeeded":
      return "success";
    case "failed":
      return "danger";
    case "initiated":
    case "pending":
    case "processing":
    case "uncertain":
      return "warning";
    case "reversed":
      return "neutral";
  }
}

function transactionStatusTone(
  status: SplitLedgerTransactionStatus,
): StatusBadgeTone {
  switch (status) {
    case "succeeded":
      return "success";
    case "failed":
      return "danger";
    case "pending":
    case "processing":
      return "warning";
    case "reversed":
      return "neutral";
  }
}

function BadgeIcon({ status }: { status: BadgeStatus }) {
  const className = "size-3.5 shrink-0";
  if (status === "succeeded" || status === "successful") {
    return <CheckCircle2 className={className} aria-hidden="true" />;
  }
  if (status === "failed") {
    return <XCircle className={className} aria-hidden="true" />;
  }
  if (status === "reversed") {
    return <RotateCcw className={className} aria-hidden="true" />;
  }
  if (
    status === "skipped" ||
    status === "uncertain" ||
    status === "partially_completed"
  ) {
    return <AlertCircle className={className} aria-hidden="true" />;
  }
  return <Clock3 className={className} aria-hidden="true" />;
}

function SummaryCard({ execution }: { execution: SplitExecutionDetailView }) {
  return (
    <section
      aria-labelledby="execution-summary-heading"
      className="rounded-[1.25rem] border border-brand-blue-100 bg-brand-blue-50 p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="execution-summary-heading"
            className="text-[0.8125rem] font-medium text-muted-foreground"
          >
            Salary used for this split
          </h2>
          <p className="mt-1 text-[0.75rem] leading-relaxed text-muted-foreground">
            {formatTimestamp(execution.createdAt)}
            {execution.completedAt
              ? ` · Finished ${formatTimestamp(execution.completedAt)}`
              : " · Still in progress"}
          </p>
        </div>
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-card text-primary">
          <Split className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      <p className="mt-4 font-display text-[2.4rem] leading-none font-semibold tracking-[-0.04em] tabular-nums text-foreground sm:text-[2.75rem]">
        {formatMinorUnits(execution.sourceAmountMinor, execution.currency)}
      </p>

      <div className="mt-4">
        <StatusBadge tone={executionStatusTone(execution.status)}>
          <BadgeIcon status={execution.status} />
          {SPLIT_EXECUTION_STATUS_LABELS[execution.status]}
        </StatusBadge>
      </div>

      <dl className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-brand-blue-100/80 bg-card px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Allocated to wallets
          </dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
            {formatMinorUnits(
              execution.allocatedWalletMinor,
              execution.currency,
            )}
          </dd>
        </div>
        <div className="rounded-xl border border-brand-blue-100/80 bg-card px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Transferred to beneficiaries
          </dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
            {formatMinorUnits(
              execution.allocatedBeneficiaryMinor,
              execution.currency,
            )}
          </dd>
        </div>
        <div className="rounded-xl border border-brand-blue-100/80 bg-card px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Skipped requested
          </dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
            {formatMinorUnits(execution.skippedMinor, execution.currency)}
          </dd>
        </div>
        <div className="rounded-xl border border-brand-blue-100/80 bg-card px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Remaining salary
          </dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
            {formatMinorUnits(execution.remainderMinor, execution.currency)}
          </dd>
        </div>
      </dl>

      {execution.pendingMinor > 0 ? (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-brand-blue-100/80 bg-card px-4 py-3 text-[0.8125rem] leading-relaxed text-foreground">
          <Clock3
            className="mt-0.5 size-4 shrink-0 text-warning"
            aria-hidden="true"
          />
          <p>
            <span className="font-semibold">
              {formatMinorUnits(execution.pendingMinor, execution.currency)}
            </span>{" "}
            is still awaiting confirmation. Pending amounts are not final until
            the transfer settles.
          </p>
        </div>
      ) : null}
    </section>
  );
}

function AllocationItem({
  allocation,
  currency,
}: {
  allocation: SplitAllocationDetailView;
  currency: string;
}) {
  const titleId = `allocation-${allocation.id}-title`;
  const skipReason = splitSkipReasonLabel(allocation.skipReason);
  const allocationReason = splitAllocationReasonLabel(allocation.reason);
  const transferGuidance = allocation.transfer
    ? splitTransferStatusGuidance(allocation.transfer.status)
    : null;
  const mutedAmount =
    allocation.status === "skipped" ||
    allocation.status === "failed" ||
    allocation.status === "reversed";
  const DestinationIcon =
    allocation.destinationType === "wallet" ? Wallet : Landmark;

  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <article aria-labelledby={titleId}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-full bg-secondary px-2.5 py-1 text-[0.72rem] font-semibold tabular-nums text-secondary-foreground">
            Priority {allocation.priority}
          </span>
          <StatusBadge tone={allocationStatusTone(allocation.status)}>
            <BadgeIcon status={allocation.status} />
            {SPLIT_ALLOCATION_STATUS_LABELS[allocation.status]}
          </StatusBadge>
        </div>

        <h3
          id={titleId}
          className="mt-2 font-display text-base leading-snug font-semibold tracking-[-0.01em] text-foreground"
        >
          {allocation.ruleName}
        </h3>

        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <DestinationIcon className="size-3.5" aria-hidden="true" />
            {splitDestinationLabel(allocation.destinationType)}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-medium text-foreground">
            {allocation.destinationName}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {splitMethodSummary(
              allocation.method,
              allocation.value,
              currency,
            )}
          </span>
        </p>

        <dl className="mt-3 grid grid-cols-2 gap-4 sm:max-w-md">
          <div>
            <dt className="text-[0.75rem] text-muted-foreground">Requested</dt>
            <dd className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">
              {formatMinorUnits(allocation.requestedMinor, currency)}
            </dd>
          </div>
          <div>
            <dt className="text-[0.75rem] text-muted-foreground">Allocated</dt>
            <dd
              className={cn(
                "mt-0.5 text-sm font-semibold tabular-nums",
                mutedAmount ? "text-muted-foreground" : "text-foreground",
              )}
            >
              {formatMinorUnits(allocation.allocatedMinor, currency)}
            </dd>
          </div>
        </dl>

        {allocation.status === "skipped" ? (
          <div className="mt-3 rounded-xl bg-secondary/30 px-3.5 py-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
            <p className="font-medium text-foreground">Skipped rule</p>
            <p className="mt-0.5">
              {skipReason ?? "This rule was skipped during this split."}
            </p>
            {allocation.skipReason === "insufficient_funds" ? (
              <p className="mt-1 tabular-nums">
                Available before this rule:{" "}
                {formatMinorUnits(allocation.availableBeforeMinor, currency)}.
              </p>
            ) : null}
          </div>
        ) : null}

        {allocationReason ? (
          <p className="mt-2 text-[0.8125rem] leading-relaxed text-destructive">
            Reason: {allocationReason}
          </p>
        ) : null}

        {allocation.transfer || allocation.transaction ? (
          <div className="mt-3 flex flex-col gap-2 rounded-xl bg-secondary/30 px-3.5 py-3 text-[0.8125rem]">
            {allocation.transfer ? (
              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                  <span className="font-medium text-foreground">Transfer</span>
                  <StatusBadge
                    tone={transferStatusTone(allocation.transfer.status)}
                  >
                    <BadgeIcon status={allocation.transfer.status} />
                    {SPLIT_TRANSFER_STATUS_LABELS[allocation.transfer.status]}
                  </StatusBadge>
                  <span className="break-all text-muted-foreground">
                    Ref {allocation.transfer.providerReference}
                  </span>
                </div>
                <p className="mt-1 break-all text-[0.75rem] text-muted-foreground">
                  {allocation.transfer.accountName
                    ? `${allocation.transfer.accountName} · `
                    : null}
                  {allocation.transfer.accountNumberMasked}
                </p>
                {allocation.transfer.failureReason ? (
                  <p className="mt-1.5 leading-relaxed text-destructive">
                    Latest update:{" "}
                    {splitAllocationReasonLabel(
                      allocation.transfer.failureReason,
                    )}
                  </p>
                ) : null}
                {transferGuidance ? (
                  <p className="mt-1.5 leading-relaxed text-muted-foreground">
                    {transferGuidance}
                  </p>
                ) : null}
              </div>
            ) : null}

            {allocation.transaction ? (
              <div
                className={cn(
                  allocation.transfer ? "border-t border-border/70 pt-2" : null,
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <span className="font-medium text-foreground">
                      Ledger entry
                    </span>
                    <StatusBadge
                      tone={transactionStatusTone(
                        allocation.transaction.status,
                      )}
                    >
                      <BadgeIcon status={allocation.transaction.status} />
                      {
                        SPLIT_TRANSACTION_STATUS_LABELS[
                          allocation.transaction.status
                        ]
                      }
                    </StatusBadge>
                    <span className="break-all text-muted-foreground">
                      Ref {allocation.transaction.reference}
                    </span>
                  </div>
                  <Link
                    href={splitTransactionHref(allocation.transaction.id)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    View transaction
                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                  </Link>
                </div>
                {allocation.transaction.statusReason ? (
                  <p className="mt-1 text-destructive">
                    Reason:{" "}
                    {splitAllocationReasonLabel(
                      allocation.transaction.statusReason,
                    )}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </article>
    </li>
  );
}

function AllocationBreakdown({
  execution,
}: {
  execution: SplitExecutionDetailView;
}) {
  const requestedTotal = execution.allocations.reduce(
    (sum, allocation) => sum + allocation.requestedMinor,
    0,
  );
  const allocatedTotal =
    execution.allocatedWalletMinor + execution.allocatedBeneficiaryMinor;

  return (
    <section
      aria-labelledby="allocation-breakdown-heading"
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="allocation-breakdown-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Allocation breakdown
          </h2>
          <p className="mt-1 max-w-xl text-[0.8125rem] leading-relaxed text-muted-foreground">
            Rules are listed in the order they ran, with what each rule
            requested and what was actually allocated.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <Split className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-4 border-y border-border/70 py-3 text-[0.8125rem] sm:max-w-md">
        <div>
          <dt className="text-muted-foreground">Requested across rules</dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
            {formatMinorUnits(requestedTotal, execution.currency)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Actual allocated</dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
            {formatMinorUnits(allocatedTotal, execution.currency)}
          </dd>
        </div>
      </dl>

      {execution.allocations.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-border bg-secondary/25 px-5 py-6 text-center">
          <h3 className="text-sm font-semibold text-foreground">
            No allocations recorded
          </h3>
          <p className="mx-auto mt-1 max-w-sm text-[0.8125rem] leading-relaxed text-muted-foreground">
            This execution did not create any rule allocations.
          </p>
        </div>
      ) : (
        <ol className="mt-2 divide-y divide-border/70">
          {execution.allocations.map((allocation) => (
            <AllocationItem
              key={allocation.id}
              allocation={allocation}
              currency={execution.currency}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function TransactionItem({
  transaction,
}: {
  transaction: SplitLinkedTransactionView;
}) {
  const reason = splitAllocationReasonLabel(transaction.statusReason);
  return (
    <li className="py-3.5 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">
            {SPLIT_TRANSACTION_TYPE_LABELS[transaction.type]}
          </p>
          <p className="mt-1 break-all text-[0.75rem] text-muted-foreground">
            Ref {transaction.reference}
          </p>
          <p className="mt-0.5 text-[0.75rem] tabular-nums text-muted-foreground">
            {formatTimestamp(transaction.createdAt)}
          </p>
        </div>
        <p className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
          {formatMinorUnits(transaction.amountMinor, transaction.currency)}
        </p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <StatusBadge tone={transactionStatusTone(transaction.status)}>
          <BadgeIcon status={transaction.status} />
          {SPLIT_TRANSACTION_STATUS_LABELS[transaction.status]}
        </StatusBadge>
        {transaction.description ? (
          <span className="text-[0.75rem] leading-relaxed text-muted-foreground">
            {transaction.description}
          </span>
        ) : null}
      </div>
      {reason ? (
        <p className="mt-1.5 text-[0.8125rem] leading-relaxed text-destructive">
          Reason: {reason}
        </p>
      ) : null}
      <Link
        href={splitTransactionHref(transaction.id)}
        className="mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1 text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        View transaction
        <ArrowUpRight className="size-3.5" aria-hidden="true" />
      </Link>
    </li>
  );
}

function TransactionsCard({
  transactions,
}: {
  transactions: SplitLinkedTransactionView[];
}) {
  return (
    <section
      aria-labelledby="execution-transactions-heading"
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="execution-transactions-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Transactions
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Ledger entries recorded for this split.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <ArrowLeftRight className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      {transactions.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-secondary/25 px-5 py-6 text-center">
          <h3 className="text-sm font-semibold text-foreground">
            No transactions linked
          </h3>
          <p className="mx-auto mt-1 max-w-sm text-[0.8125rem] leading-relaxed text-muted-foreground">
            No ledger transactions were recorded for this execution.
          </p>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-border/70">
          {transactions.map((transaction) => (
            <TransactionItem
              key={transaction.id}
              transaction={transaction}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ReceiptItem({ receipt }: { receipt: SplitReceiptView }) {
  const typeLabel = SPLIT_TRANSACTION_TYPE_LABELS[receipt.type];
  const title = receipt.destination
    ? `Receipt for ${receipt.destination.name}`
    : `${typeLabel} receipt`;
  return (
    <li className="py-3.5 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{title}</p>
          <p className="mt-1 text-[0.75rem] tabular-nums text-muted-foreground">
            Issued {formatTimestamp(receipt.issuedAt)}
          </p>
          <p className="mt-0.5 break-all text-[0.75rem] text-muted-foreground">
            Ref {receipt.reference}
          </p>
        </div>
        <p className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
          {formatMinorUnits(receipt.amountMinor, receipt.currency)}
        </p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <StatusBadge tone="success">
          <CheckCircle2 className="size-3.5" aria-hidden="true" />
          {SPLIT_TRANSACTION_STATUS_LABELS[receipt.status]}
        </StatusBadge>
        {receipt.destination ? (
          <span className="text-[0.75rem] text-muted-foreground">
            {splitDestinationLabel(receipt.destination.type)} ·{" "}
            {receipt.destination.name}
          </span>
        ) : null}
      </div>
      <Link
        href={splitReceiptHref(receipt.transactionId)}
        aria-label={`View receipt for ${receipt.destination?.name ?? typeLabel} issued ${formatTimestamp(receipt.issuedAt)}`}
        className="mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1 text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        View receipt
        <ArrowUpRight className="size-3.5" aria-hidden="true" />
      </Link>
    </li>
  );
}

function ReceiptsCard({ receipts }: { receipts: SplitReceiptView[] }) {
  return (
    <section
      aria-labelledby="execution-receipts-heading"
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="execution-receipts-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Receipts
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Issued for completed wallet allocations and beneficiary transfers.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <ReceiptText className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      {receipts.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-secondary/25 px-5 py-6 text-center">
          <h3 className="text-sm font-semibold text-foreground">
            No receipts for this split
          </h3>
          <p className="mx-auto mt-1 max-w-sm text-[0.8125rem] leading-relaxed text-muted-foreground">
            A receipt is issued when an allocation completes.
          </p>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-border/70">
          {receipts.map((receipt) => (
            <ReceiptItem key={receipt.id} receipt={receipt} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function SplitHistoryDetailPanel({
  execution,
}: {
  execution: SplitExecutionDetailView;
}) {
  const failureLabel = splitExecutionFailureLabel(execution.failureReason);
  const statusGuidance = splitExecutionStatusGuidance(execution.status);
  const failed = execution.status === "failed";
  const partiallyCompleted = execution.status === "partially_completed";
  const showStatusNotice = Boolean(failureLabel || statusGuidance);

  return (
    <div className="mx-auto max-w-6xl">
      <Link
        href="/split/history"
        className="inline-flex min-h-11 items-center gap-2 rounded-lg text-[0.8125rem] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        All split history
      </Link>

      <header className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">
            Split history
          </p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
            {splitTriggerTitle(execution.trigger)}
          </h1>
          <p className="mt-3 break-all text-[0.8125rem] text-muted-foreground">
            Ref {execution.reference}
          </p>
        </div>
        <StatusBadge
          tone={executionStatusTone(execution.status)}
          className="self-start px-3 py-1.5 text-[0.8125rem]"
        >
          <BadgeIcon status={execution.status} />
          {SPLIT_EXECUTION_STATUS_LABELS[execution.status]}
        </StatusBadge>
      </header>

      {showStatusNotice ? (
        <div
          role="status"
          className={cn(
            "mt-5 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-[0.8125rem] leading-relaxed",
            failed
              ? "border-destructive/30 bg-destructive/5"
              : partiallyCompleted
                ? "border-warning/30 bg-warning-muted/50"
                : "border-border bg-secondary/30",
          )}
        >
          <AlertCircle
            className={cn(
              "mt-0.5 size-4 shrink-0",
              failed
                ? "text-destructive"
                : partiallyCompleted
                  ? "text-warning"
                  : "text-primary",
            )}
            aria-hidden="true"
          />
          <div>
            {failureLabel ? (
              <>
                <p className="font-semibold text-foreground">
                  {failed ? "This split did not complete" : "Review this split"}
                </p>
                <p className="mt-0.5 text-foreground/80">{failureLabel}</p>
              </>
            ) : null}
            {statusGuidance ? (
              <p
                className={cn(
                  "text-foreground/80",
                  failureLabel ? "mt-1" : null,
                )}
              >
                {statusGuidance}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <SummaryCard execution={execution} />
          <AllocationBreakdown execution={execution} />
        </div>
        <aside className="flex min-w-0 flex-col gap-6">
          <TransactionsCard transactions={execution.transactions} />
          <ReceiptsCard receipts={execution.receipts} />
          <section
            aria-label="Historical record"
            className="rounded-[1.25rem] border border-dashed border-border bg-secondary/20 p-5"
          >
            <p className="flex items-start gap-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
              <ShieldCheck
                className="mt-0.5 size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              This breakdown is a permanent snapshot. It stays available even if
              a rule or destination is later changed or removed.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
