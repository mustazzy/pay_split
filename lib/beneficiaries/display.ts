import type { BeneficiaryCategory } from "./validation";
import type { BeneficiaryTransferStatus } from "./view-types";

export const BENEFICIARY_CATEGORY_LABELS: Record<
  BeneficiaryCategory,
  string
> = {
  family: "Family",
  personal: "Personal",
  rent: "Rent",
  utilities: "Utilities",
  education: "Education",
  bills: "Bills",
  other: "Other",
};

export const BENEFICIARY_CATEGORY_HINTS: Record<
  BeneficiaryCategory,
  string
> = {
  family: "Support for family members",
  personal: "Payments to people you know",
  rent: "Rent and housing payments",
  utilities: "Electricity, water, and other utilities",
  education: "School fees and learning costs",
  bills: "Recurring bills and subscriptions",
  other: "A recipient that does not fit the categories above",
};

export function beneficiaryCategoryLabel(category: string): string {
  return (
    BENEFICIARY_CATEGORY_LABELS[category as BeneficiaryCategory] ??
    category.replace(/_/g, " ")
  );
}

export const BENEFICIARY_TRANSFER_STATUS_LABELS: Record<
  BeneficiaryTransferStatus,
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

export function beneficiaryTransferStatusLabel(status: string): string {
  return (
    BENEFICIARY_TRANSFER_STATUS_LABELS[status as BeneficiaryTransferStatus] ??
    status.replace(/_/g, " ")
  );
}

export function beneficiaryTransferGuidance(
  status: BeneficiaryTransferStatus,
): string | null {
  switch (status) {
    case "initiated":
    case "pending":
    case "processing":
      return "This payout is still in progress and is not final until the bank confirms it. Do not send a duplicate payment.";
    case "failed":
      return "This payout did not complete. Check the beneficiary details and the reason before including this beneficiary in another split.";
    case "uncertain":
      return "The bank has not confirmed whether this payout completed. Do not retry it yourself. Check back later or contact support.";
    case "reversed":
      return "This payout was reversed. Check the beneficiary details before including this beneficiary in another split.";
    case "succeeded":
      return null;
  }
}

/** Digits only, accepting common spacing and dash groups from user input. */
export function normalizeAccountNumberInput(raw: string): string {
  return raw.replace(/[\s-]/g, "");
}

export function isValidAccountNumberInput(raw: string): boolean {
  return /^\d{10}$/.test(normalizeAccountNumberInput(raw));
}
