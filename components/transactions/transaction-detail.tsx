import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Split,
} from "lucide-react";
import { StatusBadge, type StatusBadgeTone } from "@/components/dashboard/status-badge";
import { ButtonLink } from "@/components/ui/button-link";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import {
  SPLIT_EXECUTION_STATUS_LABELS,
  SPLIT_EXECUTION_TRIGGER_LABELS,
} from "@/lib/splits/display";
import {
  transactionDefaultDescription,
  transactionFeeBearerLabel,
  transactionPartyKindLabel,
  transactionStatusLabel,
  transactionStatusReasonLabel,
  transactionTypeLabel,
} from "@/lib/transactions/display";
import {
  transactionReceiptHref,
} from "@/lib/transactions/filters";
import type {
  TransactionDetailView,
  TransactionPartyView,
  TransactionSplitExecutionStatus,
} from "@/lib/transactions/view-types";
import { cn } from "@/lib/utils";
import { ReceiptDownloadLink } from "./receipt-download";
import {
  TransactionStatusBadge,
  TransactionStatusIcon,
  TransactionTypeIcon,
  TransactionStatusNotice,
  transactionSignedAmount,
} from "./transaction-visuals";

function splitExecutionTone(
  status: TransactionSplitExecutionStatus,
): StatusBadgeTone {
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

function DetailItem({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-[0.75rem] font-medium text-muted-foreground">
        {label}
      </dt>
      <dd className="mt-1 text-[0.875rem] leading-relaxed text-foreground">
        {children}
      </dd>
    </div>
  );
}

function PartyBlock({
  label,
  party,
}: {
  label: string;
  party: TransactionPartyView | null;
}) {
  const kindLabel = party
    ? transactionPartyKindLabel(party.kind)
    : null;
  const showKind =
    party && kindLabel
      ? kindLabel.toLowerCase() !== party.name.toLowerCase()
      : false;
  return (
    <div>
      <h3 className="text-[0.75rem] font-medium text-muted-foreground">
        {label}
      </h3>
      {party ? (
        <div className="mt-1 space-y-0.5">
          <p className="text-sm font-semibold text-foreground">{party.name}</p>
          {showKind && kindLabel ? (
            <p className="text-[0.75rem] text-muted-foreground">{kindLabel}</p>
          ) : null}
          {party.accountName && party.accountName !== party.name ? (
            <p className="text-[0.8125rem] text-foreground/80">
              {`Account name: ${party.accountName}`}
            </p>
          ) : null}
          {party.bankName || party.bankCode ? (
            <p className="text-[0.8125rem] text-muted-foreground">
              {[party.bankName, party.bankCode ? `Code ${party.bankCode}` : null]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : null}
          {party.accountNumberMasked ? (
            <p className="text-[0.8125rem] tabular-nums text-muted-foreground">
              {party.accountNumberMasked}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">Not available</p>
      )}
    </div>
  );
}

function SummaryCard({ transaction }: { transaction: TransactionDetailView }) {
  const typeLabel = transactionTypeLabel(transaction.type);
  return (
    <section
      aria-labelledby="transaction-summary-heading"
      className="rounded-[1.25rem] border border-brand-blue-100 bg-brand-blue-50 p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="transaction-summary-heading"
            className="text-[0.8125rem] font-medium text-muted-foreground"
          >
            Transaction amount
          </h2>
          <p className="mt-1 text-[0.75rem] leading-relaxed text-muted-foreground">
            {formatTimestamp(transaction.createdAt)}
          </p>
        </div>
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-card text-primary">
          <TransactionTypeIcon type={transaction.type} />
        </span>
      </div>

      <p
        className={cn(
          "mt-4 font-display text-[2.4rem] leading-none font-semibold tracking-[-0.04em] tabular-nums sm:text-[2.75rem]",
          transaction.status === "failed" ||
            transaction.status === "reversed"
            ? "text-muted-foreground"
            : "text-foreground",
        )}
      >
        {transactionSignedAmount(transaction)}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <TransactionStatusBadge
          status={transaction.status}
          className="px-3 py-1.5 text-[0.8125rem]"
        />
        <span className="text-[0.8125rem] font-medium text-foreground/80">
          {typeLabel}
        </span>
        {transaction.feeMinor > 0 ? (
          <span className="text-[0.8125rem] tabular-nums text-muted-foreground">
            Fee {formatMinorUnits(transaction.feeMinor, transaction.currency)}
          </span>
        ) : null}
      </div>

      <p className="mt-4 max-w-2xl text-[0.95rem] leading-relaxed text-foreground/80">
        {transaction.description ??
          transactionDefaultDescription(transaction.type)}
      </p>
    </section>
  );
}

function DetailsCard({ transaction }: { transaction: TransactionDetailView }) {
  return (
    <section
      aria-labelledby="transaction-details-heading"
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="transaction-details-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Transaction details
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Ledger fields recorded for this entry, with account details masked.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <ArrowLeftRight className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      <dl className="mt-5 grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <DetailItem label="Reference">
          <span className="break-all">{transaction.reference}</span>
        </DetailItem>
        <DetailItem label="Type">
          {transactionTypeLabel(transaction.type)}
        </DetailItem>
        <DetailItem label="Category">
          {transaction.category ?? "Not set"}
        </DetailItem>
        <DetailItem label="Created">
          {formatTimestamp(transaction.createdAt)}
        </DetailItem>
        <DetailItem label="Posted">
          {transaction.postedAt
            ? formatTimestamp(transaction.postedAt)
            : "Not posted yet"}
        </DetailItem>
        <DetailItem label="Completed">
          {transaction.completedAt
            ? formatTimestamp(transaction.completedAt)
            : "Not completed yet"}
        </DetailItem>
        {transaction.reversedAt ? (
          <DetailItem label="Reversed">
            {formatTimestamp(transaction.reversedAt)}
          </DetailItem>
        ) : null}
        {transaction.provider ? (
          <DetailItem label="Provider">{transaction.provider}</DetailItem>
        ) : null}
        {transaction.providerReference ? (
          <DetailItem label="Provider reference">
            <span className="break-all">
              {transaction.providerReference}
            </span>
          </DetailItem>
        ) : null}
        {transaction.feeMinor > 0 ? (
          <DetailItem label="Fee">
            {`${formatMinorUnits(
              transaction.feeMinor,
              transaction.currency,
            )} · ${transactionFeeBearerLabel(transaction.feeBearer)}`}
          </DetailItem>
        ) : null}
      </dl>

      <div className="mt-5 grid gap-5 border-t border-border/70 pt-5 sm:grid-cols-2">
        <PartyBlock label="Source" party={transaction.source} />
        <PartyBlock label="Destination" party={transaction.destination} />
      </div>
    </section>
  );
}

function ReversalCard({ transaction }: { transaction: TransactionDetailView }) {
  if (!transaction.reversesTransaction && !transaction.reversedByTransaction) {
    return null;
  }
  return (
    <section
      aria-labelledby="transaction-reversal-heading"
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="transaction-reversal-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Reversal links
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Both the original entry and its reversal stay visible for
            traceability.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <RotateCcw className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      <ul className="mt-4 divide-y divide-border/70">
        {transaction.reversesTransaction ? (
          <li className="pb-3.5 first:pt-0 last:pb-0">
            <p className="text-sm font-semibold text-foreground">
              Reverses an earlier{" "}
              {transactionTypeLabel(
                transaction.reversesTransaction.type,
              ).toLowerCase()}
            </p>
            <p className="mt-1 break-all text-[0.75rem] text-muted-foreground">
              Ref {transaction.reversesTransaction.reference}
            </p>
            <ButtonLink
              href={`/transactions?transaction=${encodeURIComponent(
                transaction.reversesTransaction.id,
              )}`}
              variant="outline"
              className="mt-3 h-11 rounded-xl px-4"
            >
              View original transaction
            </ButtonLink>
          </li>
        ) : null}
        {transaction.reversedByTransaction ? (
          <li className="pt-3.5 first:pt-0 last:pb-0">
            <p className="text-sm font-semibold text-foreground">
              Reversed by a later entry
            </p>
            <p className="mt-1 break-all text-[0.75rem] text-muted-foreground">
              Ref {transaction.reversedByTransaction.reference} ·{" "}
              {formatTimestamp(transaction.reversedByTransaction.createdAt)}
            </p>
            <ButtonLink
              href={`/transactions?transaction=${encodeURIComponent(
                transaction.reversedByTransaction.id,
              )}`}
              variant="outline"
              className="mt-3 h-11 rounded-xl px-4"
            >
              View reversing transaction
            </ButtonLink>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

function RelatedSplitCard({
  transaction,
}: {
  transaction: TransactionDetailView;
}) {
  const rule = transaction.relatedSplitRule;
  const execution = transaction.relatedSplitExecution;
  if (!rule && !execution) return null;
  return (
    <section
      aria-labelledby="transaction-split-heading"
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="transaction-split-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Related split
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            The rule and split run that produced this ledger entry.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <Split className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      <dl className="mt-4 space-y-4 text-[0.8125rem]">
        {rule ? (
          <div>
            <dt className="text-[0.75rem] font-medium text-muted-foreground">
              Split rule
            </dt>
            <dd className="mt-1 font-semibold text-foreground">{rule.name}</dd>
            <p className="mt-0.5 text-[0.75rem] text-muted-foreground">
              {rule.destinationType === "wallet"
                ? "Wallet destination"
                : "Beneficiary destination"}
            </p>
          </div>
        ) : null}
        {execution ? (
          <div className="rounded-xl bg-secondary/30 px-3.5 py-3">
            <dt className="text-[0.75rem] font-medium text-muted-foreground">
              Split execution
            </dt>
            <dd className="mt-1.5 flex flex-wrap items-center gap-2">
              <StatusBadge tone={splitExecutionTone(execution.status)}>
                <TransactionStatusIcon
                  status={
                    execution.status === "successful"
                      ? "succeeded"
                      : execution.status === "partially_completed"
                        ? "processing"
                        : execution.status
                  }
                />
                {SPLIT_EXECUTION_STATUS_LABELS[execution.status]}
              </StatusBadge>
              <span className="text-[0.75rem] text-muted-foreground">
                {SPLIT_EXECUTION_TRIGGER_LABELS[execution.trigger]}
              </span>
            </dd>
            <p className="mt-1.5 break-all text-[0.75rem] text-muted-foreground">
              Ref {execution.reference}
            </p>
            <Link
              href={`/split/history/${encodeURIComponent(execution.id)}`}
              className="mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1 text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              View split execution
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

export function TransactionDetailPanel({
  transaction,
  backHref = "/transactions",
  autoReceiptDownload = false,
}: {
  transaction: TransactionDetailView;
  backHref?: string;
  autoReceiptDownload?: boolean;
}) {
  const typeLabel = transactionTypeLabel(transaction.type);
  const reason = transaction.statusReason
    ? transactionStatusReasonLabel(transaction.statusReason)
    : null;

  return (
    <div className="mx-auto max-w-6xl">
      <Link
        href={backHref}
        className="inline-flex min-h-11 items-center gap-2 rounded-lg text-[0.8125rem] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        All transactions
      </Link>

      <header className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">
            Transaction detail
          </p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
            {typeLabel}
          </h1>
          <p className="mt-3 break-all text-[0.8125rem] text-muted-foreground">
            Ref {transaction.reference}
          </p>
        </div>
        <TransactionStatusBadge
          status={transaction.status}
          className="self-start px-3 py-1.5 text-[0.8125rem]"
        />
      </header>

      {transaction.statusMessage ? (
        <div className="mt-5">
          <TransactionStatusNotice
            status={transaction.status}
            message={transaction.statusMessage}
            reason={reason}
          />
        </div>
      ) : reason ? (
        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-[0.8125rem] leading-relaxed">
          <AlertCircle
            className="mt-0.5 size-4 shrink-0 text-destructive"
            aria-hidden="true"
          />
          <p className="text-foreground/80">Reason: {reason}</p>
        </div>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <SummaryCard transaction={transaction} />
          <DetailsCard transaction={transaction} />
          <ReversalCard transaction={transaction} />
          <RelatedSplitCard transaction={transaction} />
        </div>

        <aside className="flex min-w-0 flex-col gap-6">
          <section
            aria-labelledby="transaction-receipt-heading"
            className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="transaction-receipt-heading"
                  className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
                >
                  Receipt
                </h2>
                <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
                  {transaction.receiptAvailable
                    ? "Download a PDF receipt generated from this ledger record."
                    : "Receipts are issued for completed salary credits, wallet allocations, beneficiary transfers, and wallet-to-salary moves."}
                </p>
              </div>
              <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
                <ReceiptText className="size-[18px]" aria-hidden="true" />
              </span>
            </div>

            {transaction.receiptAvailable ? (
              <>
                <ReceiptDownloadLink
                  href={transactionReceiptHref(transaction.id)}
                  autoDownload={autoReceiptDownload}
                  className="mt-4"
                />
                {autoReceiptDownload ? (
                  <p
                    role="status"
                    className="mt-3 text-[0.75rem] leading-relaxed text-muted-foreground"
                  >
                    Your receipt download should start automatically. Use the
                    button if it does not begin.
                  </p>
                ) : null}
              </>
            ) : (
              <p className="mt-4 rounded-xl bg-secondary/35 px-3.5 py-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
                {transaction.status === "succeeded"
                  ? "This transaction type does not issue a receipt."
                  : `This transaction is ${transactionStatusLabel(
                      transaction.status,
                    ).toLowerCase()}. A receipt becomes available after it completes.`}
              </p>
            )}
          </section>

          <section
            aria-label="Ledger record"
            className="rounded-[1.25rem] border border-dashed border-border bg-secondary/20 p-5"
          >
            <p className="flex items-start gap-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
              <ShieldCheck
                className="mt-0.5 size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              This is a permanent ledger record. It stays available even if a
              split rule or destination is later changed or removed.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
