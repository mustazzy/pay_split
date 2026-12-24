import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ReceiptText,
  RotateCcw,
} from "lucide-react";
import { ButtonLink } from "@/components/ui/button-link";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import { cn } from "@/lib/utils";
import type {
  DashboardTransactionStatus,
  DashboardTransactionType,
  DashboardTransactionView,
} from "@/lib/dashboard/view-types";
import { StatusBadge, type StatusBadgeTone } from "./status-badge";

const cardClass =
  "rounded-[1.25rem] border border-border bg-card p-5 sm:p-6";

function transactionIcon(type: DashboardTransactionType) {
  switch (type) {
    case "salary_received":
      return <ArrowDownLeft className="size-[17px]" aria-hidden="true" />;
    case "wallet_allocation":
      return <ArrowLeftRight className="size-[17px]" aria-hidden="true" />;
    case "beneficiary_transfer":
      return <ArrowUpRight className="size-[17px]" aria-hidden="true" />;
    case "wallet_to_salary":
      return <ArrowLeftRight className="size-[17px]" aria-hidden="true" />;
    case "fee":
      return <ReceiptText className="size-[17px]" aria-hidden="true" />;
    case "reversal":
    case "refund":
      return <RotateCcw className="size-[17px]" aria-hidden="true" />;
  }
}

function transactionFallback(type: DashboardTransactionType): string {
  switch (type) {
    case "salary_received":
      return "Salary credited to your salary account";
    case "wallet_allocation":
      return "Moved from salary account to a wallet";
    case "beneficiary_transfer":
      return "Sent from salary account to a beneficiary";
    case "wallet_to_salary":
      return "Moved from a wallet back to your salary account";
    case "fee":
      return "Provider fee for a beneficiary transfer";
    case "reversal":
      return "Reversal of an earlier transaction";
    case "refund":
      return "Refund of an earlier transaction";
  }
}

function statusTone(status: DashboardTransactionStatus): StatusBadgeTone {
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
  }
}

function TransactionRow({ transaction }: { transaction: DashboardTransactionView }) {
  const amountText = formatMinorUnits(
    transaction.amountMinor,
    transaction.currency,
  );
  const succeeded = transaction.status === "succeeded";
  const amountPrefix =
    succeeded && transaction.type === "salary_received"
      ? "+"
      : succeeded &&
          (transaction.type === "beneficiary_transfer" ||
            transaction.type === "fee")
        ? "−"
        : "";
  const signedAmount = `${amountPrefix}${amountText}`;

  return (
    <li className="flex items-start gap-3 py-3.5 first:pt-0 last:pb-0">
      <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
        {transactionIcon(transaction.type)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-foreground">
            {transaction.typeLabel}
          </p>
          {transaction.kind === "internal" ? (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.68rem] font-medium text-secondary-foreground">
              Internal
            </span>
          ) : transaction.kind === "external" ? (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.68rem] font-medium text-secondary-foreground">
              External
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted-foreground">
          {transaction.description ??
            transactionFallback(transaction.type)}
        </p>
        <p className="mt-1 text-[0.75rem] tabular-nums text-muted-foreground">
          {formatTimestamp(transaction.createdAt)}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <p
          className={cn(
            "text-sm font-semibold tabular-nums",
            transaction.status === "failed" ||
              transaction.status === "reversed"
              ? "text-muted-foreground"
              : "text-foreground",
          )}
        >
          {signedAmount}
        </p>
        <StatusBadge tone={statusTone(transaction.status)}>
          {transaction.statusLabel}
        </StatusBadge>
      </div>
    </li>
  );
}

export function RecentTransactionsCard({
  transactions,
}: {
  transactions: DashboardTransactionView[];
}) {
  return (
    <section
      aria-labelledby="recent-transactions-heading"
      className={cardClass}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="recent-transactions-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Recent transactions
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Salary receipts, internal allocations, and beneficiary transfers
            stay separate.
          </p>
        </div>
        <Link
          href="/transactions"
          className="inline-flex min-h-11 items-center rounded-lg px-2 text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          View transactions
        </Link>
      </div>

      {transactions.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-secondary/25 px-5 py-7 text-center">
          <span className="mx-auto inline-flex size-10 items-center justify-center rounded-xl bg-card text-muted-foreground">
            <ReceiptText className="size-[18px]" aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-semibold text-foreground">
            No transactions available
          </p>
          <p className="mx-auto mt-1 max-w-sm text-[0.8125rem] leading-relaxed text-muted-foreground">
            Confirmed salary receipts, wallet allocations, and beneficiary
            transfers will appear here with their statuses.
          </p>
          <ButtonLink
            href="/split"
            variant="outline"
            className="mt-4 h-11 rounded-xl px-4"
          >
            Review split rules
          </ButtonLink>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-border/70">
          {transactions.map((transaction) => (
            <TransactionRow
              key={transaction.id}
              transaction={transaction}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
