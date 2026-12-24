import { formatMinorUnits } from "@/lib/format/money";
import type {
  TransactionPartyView,
  TransactionStatus,
  TransactionSummaryView,
  TransactionType,
} from "./view-types";

export const TRANSACTION_TYPE_LABELS: Record<TransactionType, string> = {
  salary_received: "Salary received",
  wallet_allocation: "Wallet allocation",
  beneficiary_transfer: "Beneficiary transfer",
  wallet_to_salary: "Wallet to salary",
  fee: "Fee",
  reversal: "Reversal",
  refund: "Refund",
};

export const TRANSACTION_STATUS_LABELS: Record<TransactionStatus, string> = {
  pending: "Pending",
  processing: "Processing",
  succeeded: "Completed",
  failed: "Failed",
  reversed: "Reversed",
};

export function transactionTypeLabel(type: TransactionType): string {
  return TRANSACTION_TYPE_LABELS[type] ?? type;
}

export function transactionStatusLabel(status: TransactionStatus): string {
  return TRANSACTION_STATUS_LABELS[status] ?? status;
}

export function transactionPartyKindLabel(
  kind: TransactionPartyView["kind"],
): string {
  switch (kind) {
    case "salary_account":
      return "Salary account";
    case "wallet":
      return "Wallet";
    case "beneficiary":
      return "Beneficiary";
    case "bank_account":
      return "Bank account";
    case "platform":
      return "PaySplit platform";
    case "external":
      return "External account";
  }
}

export function transactionStatusReasonLabel(reason: string): string {
  switch (reason) {
    case "insufficient_funds":
      return "Not enough available funds";
    case "rejected":
    case "invalid_recipient":
    case "validation_failed":
      return "Rejected by the provider";
    case "provider_failed":
    case "transfer_failed":
      return "Provider could not complete this transaction";
    case "timeout":
    case "network_error":
    case "provider_unavailable":
    case "gateway_unavailable":
      return "Provider did not confirm this transaction";
    case "provider_reversed":
      return "Reversed by the provider";
    case "allocations_failed":
      return "One or more allocations failed";
    case "allocations_incomplete":
      return "Some allocations did not complete";
    default:
      return reason
        .split("_")
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");
  }
}

export function transactionDefaultDescription(type: TransactionType): string {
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

export function transactionFeeBearerLabel(
  feeBearer: string | null,
): string {
  if (!feeBearer) return "Not recorded";
  switch (feeBearer.toLowerCase()) {
    case "organization":
    case "platform":
      return "Paid by PaySplit";
    case "customer":
    case "user":
      return "Deducted from you";
    default:
      return feeBearer;
  }
}

export function transactionAmountPrefix(
  transaction: Pick<TransactionSummaryView, "type" | "status">,
): string {
  if (transaction.status !== "succeeded") return "";
  if (transaction.type === "salary_received" || transaction.type === "refund") {
    return "+";
  }
  if (
    transaction.type === "beneficiary_transfer" ||
    transaction.type === "fee"
  ) {
    return "-";
  }
  return "";
}

export function transactionStatusMessage(
  status: TransactionStatus,
  reason: string | null,
  options: { uncertain?: boolean } = {},
): string | null {
  if (status === "succeeded") return null;
  if (status === "pending") {
    return "This transaction is waiting to be processed. We will update the status when it is confirmed.";
  }
  if (status === "processing") {
    if (options.uncertain) {
      return "The provider's response was uncertain, so this transaction is still being checked. It is not marked as failed.";
    }
    return "The provider has not confirmed this transaction yet. It is not marked as failed while confirmation is pending.";
  }
  if (status === "reversed") {
    return "This transaction was reversed. The original record stays visible for traceability.";
  }
  switch (reason) {
    case "insufficient_funds":
      return "There were not enough available funds when this transaction was attempted.";
    case "rejected":
    case "invalid_recipient":
    case "validation_failed":
      return "The destination details were rejected by the provider. Review the details before trying again.";
    case "provider_failed":
    case "transfer_failed":
      return "The provider could not complete this transaction. Check the destination details before trying again.";
    case "timeout":
    case "network_error":
    case "provider_unavailable":
    case "gateway_unavailable":
      return "The provider did not confirm this transaction. Check the status before trying again.";
    case "provider_reversed":
      return "The provider reversed this transaction. The original record stays visible for traceability.";
    default:
      return "This transaction did not complete. Review the details before trying again.";
  }
}

export function transactionPartyDetail(party: TransactionPartyView | null): string | null {
  if (!party) return null;
  const parts = [
    party.accountName && party.accountName !== party.name
      ? party.accountName
      : null,
    party.bankName ??
      (party.bankCode ? `Bank code ${party.bankCode}` : null),
    party.accountNumberMasked,
  ].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function formatTransactionParty(party: TransactionPartyView | null): string {
  if (!party) return "Not available";
  const detail = transactionPartyDetail(party);
  return detail ? `${party.name} (${detail})` : party.name;
}

export function transactionAmountLabel(
  amountMinor: number,
  currency: string,
): string {
  return formatMinorUnits(amountMinor, currency);
}
