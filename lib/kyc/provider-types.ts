import type { KycIdType } from "@/lib/onboarding/steps";
import type { ProviderStatusEvent } from "@/lib/kyc/status";

export class KycProviderError extends Error {
  constructor(public readonly code: string) {
    // Never include provider response bodies, identifiers or secrets here.
    super("Identity verification provider error");
    this.name = "KycProviderError";
  }
}

export interface ProviderIdentityInput {
  countryCode: string;
  idType: KycIdType;
  identifier: string;
  firstName: string;
  lastName: string;
  documentType?: string;
  dateOfBirth?: string;
  address?: string;
}

export type ProviderIdentityOutcome =
  | "matched"
  | "not_found"
  | "mismatch"
  | "manual_review";

export interface ProviderIdentityResult {
  outcome: ProviderIdentityOutcome;
  reason?: string | null;
}

export interface ProviderCodeSendResult {
  reference: string;
  expiresAt: Date;
}

export interface ProviderCodeVerifyResult {
  valid: boolean;
  expired?: boolean;
}

export interface ProviderLivenessInput {
  countryCode: string;
  idType: KycIdType;
  identifier: string;
  selfieImage: string;
  reference: string;
}

export interface ProviderWebhookEvent {
  eventId: string | null;
  reference: string;
  eventType: string;
  status: ProviderStatusEvent;
}

export interface KycProvider {
  readonly name: string;
  /**
   * Whether this provider's configured verification process requires an OTP
   * code step before liveness. Dojah's direct BVN/NIN endpoints verify
   * synchronously and do not send a code.
   */
  readonly requiresVerificationCode: boolean;
  /** False when required credentials/config are missing. */
  isConfigured(): boolean;
  verifyIdentity(input: ProviderIdentityInput): Promise<ProviderIdentityResult>;
  sendCode(input: {
    destination: string;
    reference: string;
  }): Promise<ProviderCodeSendResult>;
  verifyCode(input: {
    code: string;
    reference: string;
  }): Promise<ProviderCodeVerifyResult>;
  verifyLiveness(input: ProviderLivenessInput): Promise<ProviderStatusEvent>;
  /** Poll a provider verification reference. Returns null when unknown. */
  getVerification(input: { reference: string }): Promise<ProviderStatusEvent | null>;
  verifyWebhook(rawBody: string, headers: Headers): boolean;
  parseWebhook(rawBody: string): ProviderWebhookEvent | null;
}
