import { formatMinorUnits } from "@/lib/format/money";
import type { RuleMethod, RuleStatus } from "@/lib/split-rules/validation";
import type { WalletCategory } from "./validation";

export const WALLET_CATEGORY_LABELS: Record<WalletCategory, string> = {
  savings: "Savings",
  emergency: "Emergency fund",
  rent: "Rent",
  bills: "Bills",
  education: "Education",
  travel: "Travel",
  investment: "Investment",
  other: "Other",
};

export const WALLET_CATEGORY_HINTS: Record<WalletCategory, string> = {
  savings: "Everyday savings or a sinking fund",
  emergency: "Money set aside for unexpected costs",
  rent: "Rent and housing payments",
  bills: "Utilities and recurring bills",
  education: "School fees and learning costs",
  travel: "Trips and travel plans",
  investment: "Longer-term investing goals",
  other: "A goal that does not fit the categories above",
};

export const RULE_STATUS_LABELS: Record<RuleStatus, string> = {
  draft: "Draft",
  active: "Active",
  paused: "Paused",
};

export function walletCategoryLabel(category: string): string {
  return (
    WALLET_CATEGORY_LABELS[category as WalletCategory] ??
    category.replace(/_/g, " ")
  );
}

export function ruleMethodSummary(
  method: RuleMethod,
  value: number,
  currency = "NGN",
): string {
  if (method === "fixed") {
    return `${formatMinorUnits(value, currency)} fixed`;
  }
  const whole = Math.floor(value / 100);
  const fraction = value % 100;
  const percent =
    fraction === 0
      ? String(whole)
      : `${whole}.${String(fraction).padStart(2, "0").replace(/0+$/, "")}`;
  return `${percent}% of each salary`;
}

export function walletActivityTypeLabel(type: string): string {
  switch (type) {
    case "wallet_allocation":
      return "Allocation from salary";
    case "wallet_to_salary":
      return "Move to salary account";
    case "reversal":
      return "Reversal";
    case "refund":
      return "Refund";
    case "salary_received":
      return "Salary received";
    case "beneficiary_transfer":
      return "Beneficiary transfer";
    case "fee":
      return "Fee";
    default:
      return type.replace(/_/g, " ");
  }
}

export function walletActivityStatusLabel(status: string): string {
  switch (status) {
    case "pending":
      return "Pending";
    case "processing":
      return "Processing";
    case "succeeded":
      return "Completed";
    case "failed":
      return "Failed";
    case "reversed":
      return "Reversed";
    default:
      return status.replace(/_/g, " ");
  }
}
