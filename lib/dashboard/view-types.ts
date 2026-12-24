export type DashboardTransactionType =
  | "salary_received"
  | "wallet_allocation"
  | "beneficiary_transfer"
  | "wallet_to_salary"
  | "fee"
  | "reversal"
  | "refund";

export type DashboardTransactionStatus =
  | "pending"
  | "processing"
  | "succeeded"
  | "failed"
  | "reversed";

export type DashboardTransactionKind =
  | "income"
  | "internal"
  | "external"
  | "adjustment";

export interface DashboardTransactionView {
  id: string;
  reference: string;
  type: DashboardTransactionType;
  typeLabel: string;
  kind: DashboardTransactionKind;
  status: DashboardTransactionStatus;
  statusLabel: string;
  amountMinor: number;
  currency: string;
  description: string | null;
  statusReason: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface DashboardWalletView {
  id: string;
  name: string;
  category: string;
  categoryLabel: string;
  currency: string;
  availableBalanceMinor: number;
  postedBalanceMinor: number;
  pendingHoldMinor: number;
  targetAmountMinor: number | null;
  targetPercentComplete: number | null;
  linkedRuleName: string | null;
}

export type DashboardSplitStatus =
  | "pending"
  | "processing"
  | "successful"
  | "partially_completed"
  | "failed";

export interface DashboardSplitActivityView {
  id: string;
  reference: string;
  trigger: "automatic" | "manual" | "admin";
  triggerLabel: string;
  status: DashboardSplitStatus;
  statusLabel: string;
  currency: string;
  sourceAmountMinor: number;
  allocatedWalletMinor: number;
  allocatedBeneficiaryMinor: number;
  totalAllocatedMinor: number;
  skippedMinor: number;
  pendingMinor: number;
  remainderMinor: number;
  failureReason: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface DashboardExpectedDatesView {
  expectedSalaryDay: number | null;
  nextExpectedSalaryDate: string | null;
  nextExpectedSplitDate: string | null;
}

export type DashboardRunNowBlocker =
  | "KYC_NOT_APPROVED"
  | "NO_ACTIVE_RULES"
  | "NO_AVAILABLE_FUNDS";

export interface DashboardRunNowView {
  eligible: boolean;
  blockers: DashboardRunNowBlocker[];
  currency: string;
  availableBalanceMinor: number;
  totalRequestedMinor: number;
  totalAllocatedMinor: number;
  remainderMinor: number;
  allocationCount: number;
  message: string | null;
}

export interface DashboardRunNowPreviewAllocation {
  ruleId: string;
  ruleName: string;
  destinationType: "wallet" | "beneficiary";
  destinationName: string;
  requestedMinor: number;
  allocatedMinor: number;
  status: "planned" | "skipped";
  skipReason: "insufficient_funds" | "zero_amount" | null;
}

export interface DashboardRunNowPreview {
  canRun: boolean;
  blockers: DashboardRunNowBlocker[];
  message: string | null;
  currency: string;
  baseAmountMinor: number;
  poolMinor: number;
  availableBalanceMinor: number;
  totalRequestedMinor: number;
  totalAllocatedMinor: number;
  allocatedWalletMinor: number;
  allocatedBeneficiaryMinor: number;
  skippedMinor: number;
  remainderMinor: number;
  allocations: DashboardRunNowPreviewAllocation[];
  reviewToken: string | null;
}

export interface DashboardRunNowExecution {
  id: string;
  reference: string;
  currency: string;
  sourceAmountMinor: number;
  allocatedWalletMinor: number;
  allocatedBeneficiaryMinor: number;
  skippedMinor: number;
  pendingMinor: number;
  remainderMinor: number;
  status: DashboardSplitStatus;
  failureReason: string | null;
}

export interface DashboardSummaryView {
  currency: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  salaryReceivedThisPeriodMinor: number;
  totalConfirmedSalaryMinor: number;
  hasConfirmedSalary: boolean;
  totalSuccessfullyAllocatedMinor: number;
  totalWalletBalanceMinor: number;
  walletCount: number;
  salaryRemainingMinor: number;
  salaryPendingHoldMinor: number;
}

export type DashboardPromptKey =
  | "expected_payday"
  | "wallet"
  | "split_rule";

export interface DashboardPromptView {
  key: DashboardPromptKey;
  title: string;
  description: string;
  actionLabel: string;
  actionHref: string;
  tone: "action" | "info";
}

export interface DashboardMetricsView {
  summary: DashboardSummaryView;
  expectedDates: DashboardExpectedDatesView;
  splitActivity: DashboardSplitActivityView[];
  wallets: DashboardWalletView[];
  recentTransactions: DashboardTransactionView[];
  runNow: DashboardRunNowView;
  prompts: DashboardPromptView[];
  generatedAt: string;
}
