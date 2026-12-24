import type { KycFlowConfig } from "@/lib/kyc/config";
import type { KycStage } from "@/lib/kyc/status";
import type {
  KycIdType,
  KycStatus,
  LivenessStatus,
} from "@/lib/onboarding/steps";

/**
 * Client-safe KYC view shapes. These mirror the JSON returned by the KYC
 * routes and never contain raw identifiers or provider payloads.
 */
export interface KycCodeStep {
  codeSent: boolean;
  maskedDestination: string | null;
  expiresAt: string | null;
}

export interface KycVerificationView {
  id: string;
  idType: KycIdType;
  maskedIdentifier: string;
  status: KycStatus;
  statusLabel: string;
  livenessStatus: LivenessStatus;
  livenessLabel: string;
  stage: KycStage;
  attemptNo: number;
  canResume: boolean;
  requiresCode: boolean;
  requiresLiveness: boolean;
  codeVerified: boolean;
  actionMessage: string | null;
  nextStep: string | null;
  createdAt: string;
  submittedAt: string | null;
  approvedAt: string | null;
}

export interface KycOverview {
  status: KycStatus;
  statusLabel: string;
  livenessStatus: LivenessStatus;
  livenessLabel: string;
  idType: KycIdType | null;
  maskedIdentifier: string | null;
  actionMessage: string | null;
  nextStep: string | null;
  canStart: boolean;
  flow: KycFlowConfig | null;
  verification: KycVerificationView | null;
}
