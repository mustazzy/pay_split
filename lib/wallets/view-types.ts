import type { RuleMethod, RuleStatus } from "@/lib/split-rules/validation";
import type { WalletCategory } from "./validation";

export interface WalletBalanceView {
  currency: string;
  postedBalanceMinor: number;
  pendingHoldMinor: number;
  availableBalanceMinor: number;
}

export interface WalletTargetProgressView {
  targetAmountMinor: number;
  currentAmountMinor: number;
  remainingAmountMinor: number;
  percentComplete: number;
}

export interface WalletLinkedRuleView {
  id: string;
  name: string;
  method: RuleMethod;
  value: number;
  priority: number;
  status: RuleStatus;
  activatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WalletActivityView {
  transactionId: string;
  reference: string;
  type: string;
  status: string;
  direction: "credit" | "debit";
  amountMinor: number;
  currency: string;
  description: string | null;
  createdAt: string;
  postedAt: string | null;
}

export interface WalletSummaryView {
  id: string;
  name: string;
  category: WalletCategory;
  targetAmountMinor: number | null;
  description: string | null;
  currency: string;
  balance: WalletBalanceView;
  targetProgress: WalletTargetProgressView | null;
  linkedRule: WalletLinkedRuleView | null;
  createdAt: string;
  updatedAt: string;
}

export interface WalletDetailView extends WalletSummaryView {
  totalAllocatedMinor: number;
  totalMovedBackMinor: number;
  pendingTransactionCount: number;
  activity: WalletActivityView[];
}

export interface WalletMoveToSalaryMovementView {
  id: string;
  reference: string;
  type: "wallet_to_salary";
  status: "pending" | "processing" | "succeeded" | "failed" | "reversed";
  amountMinor: number;
  currency: string;
  walletId: string;
  description: string | null;
  createdAt: string;
  postedAt: string | null;
  completedAt: string | null;
}

export interface WalletMoveToSalaryBalanceView {
  currency: string;
  postedBalanceMinor: number;
  pendingHoldMinor: number;
  availableBalanceMinor: number;
}

export interface MoveToSalaryResponse {
  movement: WalletMoveToSalaryMovementView;
  walletBalance: WalletMoveToSalaryBalanceView & { walletId?: string };
  salaryBalance: WalletMoveToSalaryBalanceView;
}
