import { formatMinorUnits } from "@/lib/format/money";
import { formatBasisPointsInput } from "@/lib/split-rules/display";
import type {
  AdminEligibility,
  AdminKycStatus,
  AdminSalaryAccountStatus,
  AdminRunSummaryView,
} from "./view-types";

export const ADMIN_KYC_STATUS_LABELS: Record<AdminKycStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  pending_review: "Pending review",
  action_required: "Action required",
  approved: "Approved",
  rejected: "Rejected",
  reverification_required: "Reverification required",
};

export const ADMIN_SALARY_ACCOUNT_STATUS_LABELS: Record<
  AdminSalaryAccountStatus,
  string
> = {
  pending: "Pending",
  active: "Active",
  failed: "Failed",
  deallocated: "Deallocated",
};

export const ADMIN_RUN_STATUS_LABELS: Record<
  AdminRunSummaryView["status"],
  string
> = {
  pending: "Pending",
  confirmed: "Confirmed",
  split_pending: "Split pending",
  completed: "Completed",
  failed: "Failed",
};

export const ADMIN_SALARY_STATUS_LABELS: Record<
  "pending" | "confirmed" | "failed" | "reversed",
  string
> = {
  pending: "Pending",
  confirmed: "Confirmed",
  failed: "Failed",
  reversed: "Reversed",
};

export function formatRuleValue(
  method: "fixed" | "percentage",
  value: number,
): string {
  if (method === "percentage") {
    return `${formatBasisPointsInput(value)}%`;
  }
  return formatMinorUnits(value);
}

export type AdminBadgeTone = "success" | "warning" | "danger" | "neutral";

export function eligibilityTone(eligibility: AdminEligibility): AdminBadgeTone {
  return eligibility.eligible ? "success" : "neutral";
}

export function kycTone(status: AdminKycStatus): AdminBadgeTone {
  switch (status) {
    case "approved":
      return "success";
    case "rejected":
      return "danger";
    case "pending_review":
    case "action_required":
    case "reverification_required":
      return "warning";
    default:
      return "neutral";
  }
}

export function runStatusTone(
  status: AdminRunSummaryView["status"],
): AdminBadgeTone {
  switch (status) {
    case "completed":
      return "success";
    case "failed":
      return "danger";
    case "split_pending":
    case "confirmed":
      return "warning";
    default:
      return "neutral";
  }
}
