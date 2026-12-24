export type SplitDestinationType = "wallet" | "beneficiary";
export type SplitRuleMethod = "fixed" | "percentage";
export type SplitExecutionTrigger = "automatic" | "manual" | "admin";
export type SplitExecutionStatus =
  | "pending"
  | "processing"
  | "successful"
  | "partially_completed"
  | "failed";
export type SplitAllocationStatus =
  | "pending"
  | "processing"
  | "succeeded"
  | "failed"
  | "skipped"
  | "reversed";

export type SplitLedgerTransactionType =
  | "salary_received"
  | "wallet_allocation"
  | "beneficiary_transfer"
  | "wallet_to_salary"
  | "fee"
  | "reversal"
  | "refund";

export type SplitLedgerTransactionStatus =
  | "pending"
  | "processing"
  | "succeeded"
  | "failed"
  | "reversed";

export type SplitTransferStatus =
  | "initiated"
  | "pending"
  | "processing"
  | "succeeded"
  | "failed"
  | "reversed"
  | "uncertain";

export interface SplitAllocationView {
  id: string;
  executionId: string;
  ruleId: string;
  idempotencyRef: string;
  ruleName: string;
  destinationType: SplitDestinationType;
  destinationId: string;
  destinationName: string;
  method: SplitRuleMethod;
  value: number;
  priority: number;
  requestedMinor: number;
  availableBeforeMinor: number;
  allocatedMinor: number;
  status: SplitAllocationStatus;
  skipReason: string | null;
  reason: string | null;
  ledgerTransactionId: string | null;
  transferId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SplitExecutionView {
  id: string;
  userId: string;
  salaryPaymentId: string | null;
  adminRunId: string | null;
  trigger: SplitExecutionTrigger;
  reference: string;
  idempotencyKey: string | null;
  currency: string;
  sourceAmountMinor: number;
  allocatedWalletMinor: number;
  allocatedBeneficiaryMinor: number;
  skippedMinor: number;
  pendingMinor: number;
  remainderMinor: number;
  status: SplitExecutionStatus;
  failureReason: string | null;
  createdAt: string;
  completedAt: string | null;
  updatedAt: string;
  allocations: SplitAllocationView[];
}

export interface SplitExecutionSummaryView {
  id: string;
  userId: string;
  salaryPaymentId: string | null;
  adminRunId: string | null;
  trigger: SplitExecutionTrigger;
  reference: string;
  currency: string;
  sourceAmountMinor: number;
  allocatedWalletMinor: number;
  allocatedBeneficiaryMinor: number;
  skippedMinor: number;
  pendingMinor: number;
  remainderMinor: number;
  status: SplitExecutionStatus;
  failureReason: string | null;
  createdAt: string;
  completedAt: string | null;
  updatedAt: string;
}

export interface SplitExecutionPaginationView {
  limit: number;
  offset: number;
  total: number;
  hasMore: boolean;
}

export interface SplitExecutionListView {
  executions: SplitExecutionSummaryView[];
  pagination: SplitExecutionPaginationView;
}

export interface SplitLinkedTransactionView {
  id: string;
  reference: string;
  type: SplitLedgerTransactionType;
  status: SplitLedgerTransactionStatus;
  statusReason: string | null;
  amountMinor: number;
  currency: string;
  description: string | null;
  allocationId: string | null;
  transferId: string | null;
  reversesTransactionId: string | null;
  createdAt: string;
  postedAt: string | null;
  completedAt: string | null;
  reversedAt: string | null;
}

export interface SplitReceiptDestinationView {
  type: SplitDestinationType;
  id: string;
  name: string;
}

export interface SplitReceiptView {
  id: string;
  transactionId: string;
  allocationId: string | null;
  reference: string;
  type: SplitLedgerTransactionType;
  status: SplitLedgerTransactionStatus;
  amountMinor: number;
  currency: string;
  issuedAt: string;
  source: "salary_account";
  destination: SplitReceiptDestinationView | null;
  description: string | null;
}

export interface SplitLinkedTransferView {
  id: string;
  allocationId: string;
  beneficiaryId: string;
  provider: string;
  providerReference: string;
  status: SplitTransferStatus;
  amountMinor: number;
  feeMinor: number;
  currency: string;
  failureReason: string | null;
  bankCode: string;
  accountNumberMasked: string;
  accountName: string | null;
  attemptCount: number;
  lastReconciledAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SplitAllocationDetailView extends SplitAllocationView {
  transaction: SplitLinkedTransactionView | null;
  transfer: SplitLinkedTransferView | null;
}

export interface SplitExecutionDetailView
  extends Omit<SplitExecutionView, "allocations"> {
  allocations: SplitAllocationDetailView[];
  transactions: SplitLinkedTransactionView[];
  receipts: SplitReceiptView[];
}
