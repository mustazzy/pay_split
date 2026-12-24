import type { LedgerTransactionStatus, LedgerTransactionType } from "@/lib/ledger/types";

export type TransactionType = LedgerTransactionType;
export type TransactionStatus = LedgerTransactionStatus;

export type TransactionSplitExecutionTrigger =
  | "automatic"
  | "manual"
  | "admin";

export type TransactionSplitExecutionStatus =
  | "pending"
  | "processing"
  | "successful"
  | "partially_completed"
  | "failed";

export type TransactionPartyKind =
  | "salary_account"
  | "wallet"
  | "beneficiary"
  | "bank_account"
  | "platform"
  | "external";

export interface TransactionPartyView {
  kind: TransactionPartyKind;
  id: string | null;
  name: string;
  accountName: string | null;
  bankCode: string | null;
  bankName: string | null;
  accountNumberMasked: string | null;
}

export interface TransactionSummaryView {
  id: string;
  reference: string;
  type: TransactionType;
  status: TransactionStatus;
  statusReason: string | null;
  statusMessage: string | null;
  amountMinor: number;
  currency: string;
  description: string | null;
  createdAt: string;
  postedAt: string | null;
  completedAt: string | null;
  reversedAt: string | null;
  source: TransactionPartyView | null;
  destination: TransactionPartyView | null;
  category: string | null;
  walletId: string | null;
  beneficiaryId: string | null;
  provider: string | null;
  providerReference: string | null;
  feeMinor: number;
  feeBearer: string | null;
  reversesTransactionId: string | null;
  receiptAvailable: boolean;
  relatedSplitRule: TransactionSplitRuleRefView | null;
  relatedSplitExecution: TransactionSplitExecutionRefView | null;
}

export interface TransactionSplitRuleRefView {
  id: string;
  name: string;
  destinationType: "wallet" | "beneficiary";
}

export interface TransactionSplitExecutionRefView {
  id: string;
  reference: string;
  trigger: TransactionSplitExecutionTrigger;
  status: TransactionSplitExecutionStatus;
}

export interface TransactionReferenceView {
  id: string;
  reference: string;
  type: TransactionType;
  status: TransactionStatus;
}

export interface TransactionReversalRefView {
  id: string;
  reference: string;
  createdAt: string;
}

export interface TransactionDetailView extends TransactionSummaryView {
  reversesTransaction: TransactionReferenceView | null;
  reversedByTransaction: TransactionReversalRefView | null;
}

export interface TransactionPaginationView {
  limit: number;
  offset: number;
  total: number;
  hasMore: boolean;
}

export interface TransactionListView {
  transactions: TransactionSummaryView[];
  pagination: TransactionPaginationView;
}

export interface TransactionTypeTotalView {
  type: TransactionType;
  count: number;
  amountMinor: number;
}

export interface TransactionStatusTotalView {
  status: TransactionStatus;
  count: number;
  amountMinor: number;
}

export interface StatementSummaryView {
  from: string;
  to: string;
  generatedAt: string;
  currency: string;
  transactionCount: number;
  totalAmountMinor: number;
  byType: TransactionTypeTotalView[];
  byStatus: TransactionStatusTotalView[];
}

export interface StatementAccountView {
  name: string;
  email: string;
}

export interface StatementView {
  from: string;
  to: string;
  generatedAt: string;
  account: StatementAccountView;
  summary: StatementSummaryView;
  transactions: TransactionSummaryView[];
}

export interface TransactionReceiptView {
  receiptNumber: string;
  generatedAt: string;
  transaction: TransactionDetailView;
}
