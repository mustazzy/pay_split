import type { RuleMethod, RuleStatus } from "@/lib/split-rules/validation";
import type { BeneficiaryCategory } from "./validation";

export interface BeneficiaryView {
  id: string;
  name: string;
  category: BeneficiaryCategory;
  bankCode: string;
  bankName: string;
  accountNumberMasked: string;
  accountName: string | null;
  narration: string | null;
  resolvedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BeneficiaryLinkedRuleView {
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

export type BeneficiaryTransferStatus =
  | "initiated"
  | "pending"
  | "processing"
  | "succeeded"
  | "failed"
  | "reversed"
  | "uncertain";

export interface BeneficiaryTransferSummaryView {
  id: string;
  providerReference: string;
  status: BeneficiaryTransferStatus;
  amountMinor: number;
  feeMinor: number;
  currency: string;
  failureReason: string | null;
  bankCode: string;
  accountNumberMasked: string;
  accountName: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface BeneficiaryDetailView extends BeneficiaryView {
  linkedRule: BeneficiaryLinkedRuleView | null;
  recentTransfers: BeneficiaryTransferSummaryView[];
}

export interface BankOption {
  code: string;
  name: string;
  logoUrl: string | null;
}

export interface ResolvedBankAccountView {
  bankCode: string;
  bankName: string | null;
  accountName: string;
  accountNumberMasked: string;
}
