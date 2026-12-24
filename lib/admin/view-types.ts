import type { SplitExecutionDetailView, SplitExecutionStatus } from "@/lib/splits/view-types";

export type AdminKycStatus =
  | "not_started"
  | "in_progress"
  | "pending_review"
  | "action_required"
  | "approved"
  | "rejected"
  | "reverification_required";

export type AdminSalaryAccountStatus =
  | "pending"
  | "active"
  | "failed"
  | "deallocated";

export type AdminPayInIneligibleReason =
  | "KYC_NOT_APPROVED"
  | "NO_SALARY_ACCOUNT"
  | "SALARY_ACCOUNT_NOT_ACTIVE"
  | "SALARY_ACCOUNT_INCOMPLETE";

export interface AdminEligibility {
  eligible: boolean;
  reasonCode: AdminPayInIneligibleReason | null;
  reason: string | null;
}

export interface AdminPaginationView {
  limit: number;
  offset: number;
  total: number;
  hasMore: boolean;
}

export interface AdminOverviewTotals {
  registeredUsers: number;
  verifiedUsers: number;
  unverifiedUsers: number;
  confirmedSalaryCount: number;
  confirmedSalaryTotalMinor: number;
}

export interface AdminOverviewView {
  totals: AdminOverviewTotals;
  currency: string;
}

export interface AdminUserSummary {
  id: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string;
  emailVerified: boolean;
  kycStatus: AdminKycStatus;
  verified: boolean;
  salaryAccountStatus: AdminSalaryAccountStatus | null;
  salaryAccountNumberMasked: string | null;
  eligibility: AdminEligibility;
  createdAt: string;
}

export interface AdminUserListView {
  users: AdminUserSummary[];
  pagination: AdminPaginationView;
}

export interface AdminUserSalaryAccountView {
  id: string;
  status: AdminSalaryAccountStatus;
  bankName: string | null;
  bankCode: string | null;
  accountName: string | null;
  accountNumberMasked: string | null;
  currency: string;
  provisionedAt: string | null;
  createdAt: string;
}

export interface AdminUserVerificationView {
  id: string;
  idType: "bvn" | "nin" | "international";
  idLast4: string;
  status: AdminKycStatus;
  livenessStatus:
    | "not_started"
    | "pending"
    | "passed"
    | "failed"
    | "action_required";
  submittedAt: string | null;
  approvedAt: string | null;
  failureReason: string | null;
}

export interface AdminUserProfileView {
  countryCode: string | null;
  countryName: string | null;
  phone: string | null;
  expectedSalaryDay: number | null;
  kycStatus: AdminKycStatus;
  createdAt: string;
}

export interface AdminUserDestinationRuleView {
  id: string;
  name: string;
  method: "fixed" | "percentage";
  value: number;
  priority: number;
  status: "draft" | "active" | "paused";
  deletedAt: string | null;
  createdAt: string;
  outcomes: AdminDestinationOutcomeView[];
}

export interface AdminDestinationOutcomeView {
  executionId: string;
  executionReference: string;
  executionStatus: SplitExecutionStatus;
  triggeredAt: string;
  status: "pending" | "processing" | "succeeded" | "failed" | "skipped" | "reversed";
  requestedMinor: number;
  allocatedMinor: number;
  skipReason: string | null;
  reason: string | null;
}

export interface AdminUserDestinationView {
  type: "wallet" | "beneficiary";
  id: string;
  name: string;
  category: string;
  bankName: string | null;
  accountNumberMasked: string | null;
  targetAmountMinor: number | null;
  deletedAt: string | null;
  createdAt: string;
  rule: AdminUserDestinationRuleView | null;
}

export interface AdminSalaryTransactionView {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  salaryAccountMasked: string | null;
  provider: string;
  providerReference: string;
  providerTransactionId: string;
  amountMinor: number;
  feeMinor: number;
  currency: string;
  status: "pending" | "confirmed" | "failed" | "reversed";
  paidAt: string | null;
  confirmedAt: string | null;
  createdAt: string;
}

export interface AdminSalaryTransactionListView {
  transactions: AdminSalaryTransactionView[];
  pagination: AdminPaginationView;
}

export interface AdminSalaryTransactionDetailView
  extends AdminSalaryTransactionView {
  sender: {
    accountName: string | null;
    bankCode: string | null;
    accountNumberMasked: string | null;
  } | null;
  splitExecution: SplitExecutionDetailView | null;
  adminRunIds: string[];
}

export interface AdminUserDetailView {
  user: {
    id: string;
    firstName: string;
    lastName: string;
    name: string;
    email: string;
    emailVerified: boolean;
    role: "customer" | "admin";
    createdAt: string;
  };
  profile: AdminUserProfileView;
  verification: AdminUserVerificationView | null;
  salaryAccount: AdminUserSalaryAccountView | null;
  eligibility: AdminEligibility;
  destinations: AdminUserDestinationView[];
  salaryTransactions: AdminSalaryTransactionView[];
  recentTransactions: AdminRecentTransactionView[];
  recentExecutions: AdminExecutionSummaryView[];
}

export interface AdminRecentTransactionView {
  id: string;
  reference: string;
  type: string;
  status: string;
  amountMinor: number;
  currency: string;
  description: string | null;
  createdAt: string;
}

export interface AdminExecutionSummaryView {
  id: string;
  reference: string;
  trigger: "automatic" | "manual" | "admin";
  status: SplitExecutionStatus;
  sourceAmountMinor: number;
  remainderMinor: number;
  currency: string;
  createdAt: string;
  completedAt: string | null;
}

export interface AdminPayInRulePreview {
  ruleId: string;
  ruleName: string;
  priority: number;
  method: "fixed" | "percentage";
  value: number;
  destinationType: "wallet" | "beneficiary";
  destinationName: string;
  requestedMinor: number | null;
  allocatedMinor: number | null;
  status: "planned" | "skipped" | null;
  skipReason: string | null;
}

export interface AdminPayInPreviewView {
  user: {
    id: string;
    name: string;
    email: string;
  };
  eligibility: AdminEligibility;
  salaryAccount: AdminUserSalaryAccountView | null;
  activeRules: AdminPayInRulePreview[];
  currency: string;
  amountMinor: number | null;
  totals: {
    requestedMinor: number;
    allocatedMinor: number;
    skippedMinor: number;
    remainderMinor: number;
  } | null;
  ready: boolean;
}

export interface AdminRunSummaryView {
  id: string;
  adminUserId: string;
  adminName: string;
  userId: string;
  userName: string;
  userEmail: string;
  type: string;
  amountMinor: number;
  submittedAmountMinor: number | null;
  confirmedAmountMinor: number | null;
  currency: string;
  providerReference: string;
  providerTransactionId: string | null;
  status: "pending" | "confirmed" | "split_pending" | "completed" | "failed";
  salaryPaymentId: string | null;
  splitExecutionId: string | null;
  isTest: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminRunListView {
  runs: AdminRunSummaryView[];
  pagination: AdminPaginationView;
}

export interface AdminRunDetailView extends AdminRunSummaryView {
  result: Record<string, unknown> | null;
  salaryPayment: AdminSalaryTransactionView | null;
  splitExecution: SplitExecutionDetailView | null;
}
