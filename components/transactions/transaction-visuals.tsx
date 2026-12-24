import {
  AlertCircle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  Clock3,
  ReceiptText,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { StatusBadge, type StatusBadgeTone } from "@/components/dashboard/status-badge";
import {
  formatMinorUnits,
} from "@/lib/format/money";
import {
  TRANSACTION_STATUS_LABELS,
  transactionAmountPrefix,
  transactionStatusLabel,
} from "@/lib/transactions/display";
import type {
  TransactionStatus,
  TransactionSummaryView,
  TransactionType,
} from "@/lib/transactions/view-types";
import { cn } from "@/lib/utils";

export function transactionStatusTone(
  status: TransactionStatus,
): StatusBadgeTone {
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

export function TransactionStatusIcon({
  status,
  className,
}: {
  status: TransactionStatus;
  className?: string;
}) {
  const classes = cn("size-3.5 shrink-0", className);
  switch (status) {
    case "succeeded":
      return <CheckCircle2 className={classes} aria-hidden="true" />;
    case "failed":
      return <XCircle className={classes} aria-hidden="true" />;
    case "reversed":
      return <RotateCcw className={classes} aria-hidden="true" />;
    case "pending":
    case "processing":
      return <Clock3 className={classes} aria-hidden="true" />;
  }
}

export function TransactionStatusBadge({
  status,
  className,
}: {
  status: TransactionStatus;
  className?: string;
}) {
  return (
    <StatusBadge tone={transactionStatusTone(status)} className={className}>
      <TransactionStatusIcon status={status} />
      {TRANSACTION_STATUS_LABELS[status] ?? transactionStatusLabel(status)}
    </StatusBadge>
  );
}

export function TransactionTypeIcon({
  type,
  className,
}: {
  type: TransactionType;
  className?: string;
}) {
  const classes = cn("size-[17px]", className);
  switch (type) {
    case "salary_received":
      return <ArrowDownLeft className={classes} aria-hidden="true" />;
    case "wallet_allocation":
    case "wallet_to_salary":
      return <ArrowLeftRight className={classes} aria-hidden="true" />;
    case "beneficiary_transfer":
      return <ArrowUpRight className={classes} aria-hidden="true" />;
    case "fee":
      return <ReceiptText className={classes} aria-hidden="true" />;
    case "reversal":
    case "refund":
      return <RotateCcw className={classes} aria-hidden="true" />;
  }
}

export function transactionSignedAmount(
  transaction: Pick<TransactionSummaryView, "type" | "status" | "amountMinor" | "currency">,
): string {
  const amount = formatMinorUnits(
    transaction.amountMinor,
    transaction.currency,
  );
  return `${transactionAmountPrefix(transaction)}${amount}`;
}

export function TransactionStatusNotice({
  status,
  message,
  reason,
}: {
  status: TransactionStatus;
  message: string;
  reason?: string | null;
}) {
  const failed = status === "failed";
  const reversed = status === "reversed";
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2.5 rounded-xl border px-4 py-3 text-[0.8125rem] leading-relaxed",
        failed
          ? "border-destructive/30 bg-destructive/5"
          : reversed
            ? "border-border bg-secondary/35"
            : "border-warning/30 bg-warning-muted/50",
      )}
    >
      <AlertCircle
        className={cn(
          "mt-0.5 size-4 shrink-0",
          failed
            ? "text-destructive"
            : reversed
              ? "text-muted-foreground"
              : "text-warning",
        )}
        aria-hidden="true"
      />
      <div>
        <p className="font-semibold text-foreground">
          {failed
            ? "This transaction did not complete"
            : reversed
              ? "This transaction was reversed"
              : "Waiting for confirmation"}
        </p>
        <p className="mt-0.5 text-foreground/80">{message}</p>
        {reason ? (
          <p className="mt-1 text-foreground/80">
            Reason: {reason}
          </p>
        ) : null}
      </div>
    </div>
  );
}
