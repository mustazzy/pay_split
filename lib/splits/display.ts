import { formatBasisPointsInput } from "@/lib/split-rules/display";
import { formatMinorUnits } from "@/lib/format/money";
import type {
  SplitAllocationStatus,
  SplitDestinationType,
  SplitExecutionStatus,
  SplitExecutionTrigger,
  SplitLedgerTransactionStatus,
  SplitLedgerTransactionType,
  SplitRuleMethod,
  SplitTransferStatus,
} from "./view-types";

export const SPLIT_EXECUTION_STATUS_LABELS: Record<
  SplitExecutionStatus,
  string
> = {
  pending: "Pending",
  processing: "Processing",
  successful: "Completed",
  partially_completed: "Partially completed",
  failed: "Failed",
};

export const SPLIT_EXECUTION_TRIGGER_LABELS: Record<
  SplitExecutionTrigger,
  string
> = {
  automatic: "Automatic",
  manual: "Run Now",
  admin: "Admin pay-in",
};

export const SPLIT_ALLOCATION_STATUS_LABELS: Record<
  SplitAllocationStatus,
  string
> = {
  pending: "Pending",
  processing: "Processing",
  succeeded: "Completed",
  failed: "Failed",
  skipped: "Skipped",
  reversed: "Reversed",
};

export const SPLIT_TRANSACTION_TYPE_LABELS: Record<
  SplitLedgerTransactionType,
  string
> = {
  salary_received: "Salary received",
  wallet_allocation: "Wallet allocation",
  beneficiary_transfer: "Beneficiary transfer",
  wallet_to_salary: "Wallet to salary",
  fee: "Fee",
  reversal: "Reversal",
  refund: "Refund",
};

export const SPLIT_TRANSACTION_STATUS_LABELS: Record<
  SplitLedgerTransactionStatus,
  string
> = {
  pending: "Pending",
  processing: "Processing",
  succeeded: "Completed",
  failed: "Failed",
  reversed: "Reversed",
};

export const SPLIT_TRANSFER_STATUS_LABELS: Record<
  SplitTransferStatus,
  string
> = {
  initiated: "Initiated",
  pending: "Pending",
  processing: "Processing",
  succeeded: "Completed",
  failed: "Failed",
  reversed: "Reversed",
  uncertain: "Needs review",
};

export function splitDestinationLabel(type: SplitDestinationType): string {
  return type === "wallet" ? "Wallet" : "Beneficiary";
}

export function splitTriggerTitle(trigger: SplitExecutionTrigger): string {
  switch (trigger) {
    case "automatic":
      return "Automatic split";
    case "manual":
      return "Run Now split";
    case "admin":
      return "Admin pay-in split";
  }
}

export function splitMethodSummary(
  method: SplitRuleMethod,
  value: number,
  currency: string,
): string {
  if (method === "fixed") {
    return `Fixed ${formatMinorUnits(value, currency)}`;
  }
  return `${formatBasisPointsInput(value)}% of salary`;
}

function humanizeCode(value: string): string {
  const normalised = value.replace(/[_-]+/g, " ").trim();
  if (!normalised) return value;
  return normalised.charAt(0).toUpperCase() + normalised.slice(1);
}

export function splitSkipReasonLabel(reason: string | null): string | null {
  if (!reason) return null;
  switch (reason) {
    case "insufficient_funds":
      return "Not enough available salary was left to fund this rule.";
    case "zero_amount":
      return "This rule worked out to zero at this salary amount.";
    default:
      return humanizeCode(reason);
  }
}

export function splitAllocationReasonLabel(reason: string | null): string | null {
  if (!reason) return null;
  switch (reason) {
    case "rejected":
      return "The provider rejected this transfer.";
    case "provider_failed":
      return "The provider could not complete this transfer.";
    case "provider_uncertain":
      return "The transfer outcome is uncertain and needs reconciliation.";
    case "transfer_failed":
      return "The transfer did not complete.";
    case "kyc_not_approved":
      return "Identity verification was not approved for this split.";
    case "destination_unavailable":
      return "The destination was not available when this split ran.";
    default:
      return humanizeCode(reason);
  }
}

export function splitExecutionFailureLabel(reason: string | null): string | null {
  if (!reason) return null;
  switch (reason) {
    case "allocations_failed":
      return "One or more allocations failed. Review the breakdown below.";
    case "allocations_incomplete":
      return "Some rules were skipped or a transfer did not finish. Review the breakdown below.";
    case "transfer_failed":
      return "A beneficiary transfer did not complete. Review the breakdown below.";
    case "rejected":
      return "A transfer was rejected by the provider. Review the breakdown below.";
    case "no_active_rules":
      return "No active split rules were available for this run.";
    default:
      return humanizeCode(reason);
  }
}

export function splitExecutionStatusGuidance(
  status: SplitExecutionStatus,
): string | null {
  switch (status) {
    case "pending":
      return "This split is queued and has not started yet. You do not need to run it again. Check back here for updates.";
    case "processing":
      return "This split is still in progress. Final amounts can change until every allocation settles. Check back here for the result.";
    case "partially_completed":
      return "Some allocations completed while others were skipped or failed. Review the breakdown below, then update the affected rule or destination before running another split.";
    case "failed":
      return "This run did not complete. Review the breakdown below to see what happened, fix the issue, then run a split again when you are ready.";
    case "successful":
      return null;
  }
}

export function splitTransferStatusGuidance(
  status: SplitTransferStatus,
): string | null {
  switch (status) {
    case "initiated":
    case "pending":
    case "processing":
      return "This transfer is still in progress and is not final until the provider confirms it. Do not send a duplicate payment.";
    case "failed":
      return "This transfer did not complete. Check the beneficiary details and the reason before sending another payout.";
    case "uncertain":
      return "The provider has not confirmed whether this transfer completed. Do not retry it yourself. Check back later or contact support.";
    case "reversed":
      return "This transfer was reversed. Check the beneficiary details before sending another payout.";
    case "succeeded":
      return null;
  }
}

export function splitReceiptHref(transactionId: string): string {
  return `/transactions?transaction=${encodeURIComponent(transactionId)}&receipt=1`;
}

export function splitTransactionHref(transactionId: string): string {
  return `/transactions?transaction=${encodeURIComponent(transactionId)}`;
}
