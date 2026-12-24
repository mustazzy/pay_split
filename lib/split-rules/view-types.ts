import type { KycStatus } from "@/lib/kyc/status";
import type {
  RuleDestinationType,
  RuleMethod,
  RuleStatus,
} from "./validation";

export type SplitRuleReadinessBlocker =
  | "RULE_NOT_ACTIVE"
  | "KYC_NOT_APPROVED"
  | "DESTINATION_UNAVAILABLE";

export type SplitRuleActivationBlocker =
  | "RULE_NOT_DRAFT"
  | "KYC_NOT_APPROVED"
  | "DESTINATION_UNAVAILABLE";

export interface SplitRuleDestinationView {
  type: RuleDestinationType;
  id: string;
  name: string;
  category: string;
  currency: string | null;
  bankCode: string | null;
  bankName: string | null;
  accountNumberMasked: string | null;
  accountName: string | null;
}

export interface SplitRuleReadinessView {
  ready: boolean;
  blockers: SplitRuleReadinessBlocker[];
}

export interface SplitRuleView {
  id: string;
  name: string;
  destinationType: RuleDestinationType;
  destinationId: string;
  destination: SplitRuleDestinationView | null;
  method: RuleMethod;
  value: number;
  valueUnit: "minor" | "basis_points";
  priority: number;
  status: RuleStatus;
  activatedAt: string | null;
  deletedAt: string | null;
  readiness: SplitRuleReadinessView;
  createdAt: string;
  updatedAt: string;
}

export type SplitRuleExecutionTrigger = "automatic" | "manual" | "admin";

export type SplitRuleExecutionStatus =
  | "pending"
  | "processing"
  | "successful"
  | "partially_completed"
  | "failed";

export type SplitRuleAllocationStatus =
  | "pending"
  | "processing"
  | "succeeded"
  | "failed"
  | "skipped"
  | "reversed";

export interface SplitRuleExecutionHistoryView {
  id: string;
  executionId: string;
  executionReference: string;
  trigger: SplitRuleExecutionTrigger;
  executionStatus: SplitRuleExecutionStatus;
  executionCreatedAt: string;
  executionCompletedAt: string | null;
  ruleName: string;
  destinationType: RuleDestinationType;
  destinationId: string;
  destinationName: string;
  method: RuleMethod;
  value: number;
  priority: number;
  requestedMinor: number;
  availableBeforeMinor: number;
  allocatedMinor: number;
  status: SplitRuleAllocationStatus;
  skipReason: string | null;
  reason: string | null;
  ledgerTransactionId: string | null;
  transferId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SplitRuleDetailView extends SplitRuleView {
  executionHistory: SplitRuleExecutionHistoryView[];
}

export interface SplitRuleReviewView {
  ruleName: string;
  destination: SplitRuleDestinationView | null;
  category: string | null;
  allocationMethod: RuleMethod;
  allocationValue: number;
  valueUnit: "minor" | "basis_points";
  priority: number;
}

export interface SplitRuleActivationPreviewView {
  canActivate: boolean;
  requiresConfirmation: true;
  status: RuleStatus;
  blockers: SplitRuleActivationBlocker[];
  kycStatus: KycStatus;
  message: string | null;
  nextStep: string | null;
}

export interface SplitRulePreviewView {
  rule: SplitRuleView;
  review: SplitRuleReviewView;
  activation: SplitRuleActivationPreviewView;
}

export interface DeletedSplitRuleView {
  id: string;
  deletedAt: string;
}

export interface SplitRuleDestinationOption {
  type: RuleDestinationType;
  id: string;
  name: string;
  detail: string;
  existingRuleId: string | null;
}
