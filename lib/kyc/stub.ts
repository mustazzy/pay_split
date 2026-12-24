import "server-only";
import { randomUUID } from "node:crypto";
import type {
  KycProvider,
  ProviderCodeSendResult,
  ProviderCodeVerifyResult,
  ProviderIdentityInput,
  ProviderIdentityResult,
  ProviderLivenessInput,
  ProviderWebhookEvent,
} from "@/lib/kyc/provider-types";
import {
  mapProviderStatus,
  type ProviderStatusEvent,
} from "@/lib/kyc/status";
import { verifyDojahWebhookSignature } from "@/lib/kyc/webhook-signature";

export const STUB_OTP_CODE = "1234";

export interface StubProviderOptions {
  apiKey?: string;
  webhookSecret?: string;
}

function decodeBase64Marker(image: string): string {
  try {
    return Buffer.from(image, "base64").toString("utf8");
  } catch {
    return "";
  }
}

/**
 * Deterministic stub provider used only when `KYC_PROVIDER=stub` (tests and
 * stub-first local development). It never performs network calls and cannot
 * be enabled in production by the provider registry.
 *
 * Liveness marker controls let tests exercise every outcome through the API:
 * - `LIVENESS_FAIL` → action_required / liveness failed
 * - `FACE_MISMATCH` → rejected / liveness passed, identity mismatch
 * - `PENDING_REVIEW` → pending_review
 * - anything else → approved
 */
export function createStubKycProvider(
  options: StubProviderOptions = {},
): KycProvider {
  const configured = true;

  return {
    name: "stub",
    requiresVerificationCode: true,
    isConfigured: () => configured,

    async verifyIdentity(
      input: ProviderIdentityInput,
    ): Promise<ProviderIdentityResult> {
      if (input.idType === "international") {
        return { outcome: "manual_review", reason: "manual_review" };
      }
      if (input.identifier === "00000000000") {
        return { outcome: "not_found", reason: "identifier_not_found" };
      }
      if (input.identifier === "11111111111") {
        return { outcome: "mismatch", reason: "identity_mismatch" };
      }
      return { outcome: "matched" };
    },

    async sendCode(): Promise<ProviderCodeSendResult> {
      return {
        reference: `stub-otp-${randomUUID()}`,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      };
    },

    async verifyCode(input): Promise<ProviderCodeVerifyResult> {
      if (!input.reference.startsWith("stub-otp-")) {
        return { valid: false, expired: true };
      }
      return { valid: input.code === STUB_OTP_CODE };
    },

    async verifyLiveness(
      input: ProviderLivenessInput,
    ): Promise<ProviderStatusEvent> {
      const marker = decodeBase64Marker(input.selfieImage);
      if (marker.includes("LIVENESS_FAIL")) {
        return {
          status: "action_required",
          livenessPassed: false,
          reason: "liveness_check_failed",
        };
      }
      if (marker.includes("FACE_MISMATCH")) {
        return {
          status: "rejected",
          livenessPassed: true,
          identityMatched: false,
          reason: "face_mismatch",
        };
      }
      if (marker.includes("PENDING_REVIEW")) {
        return {
          status: "pending_review",
          livenessPassed: true,
          identityMatched: true,
          reason: "manual_review",
        };
      }
      return {
        status: "approved",
        livenessPassed: true,
        identityMatched: true,
      };
    },

    async getVerification(): Promise<ProviderStatusEvent | null> {
      return null;
    },

    verifyWebhook(rawBody, headers) {
      return verifyDojahWebhookSignature(rawBody, headers, {
        apiKey: options.apiKey,
        webhookSecret: options.webhookSecret,
      });
    },

    parseWebhook(rawBody): ProviderWebhookEvent | null {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return null;
      }
      if (typeof parsed !== "object" || parsed === null) return null;
      const body = parsed as Record<string, unknown>;
      const reference =
        typeof body.reference_id === "string" ? body.reference_id : null;
      const status =
        typeof body.verification_status === "string"
          ? body.verification_status
          : typeof body.status === "string"
            ? body.status
            : null;
      if (!reference || !status) return null;
      const data =
        typeof body.data === "object" && body.data !== null
          ? (body.data as Record<string, unknown>)
          : {};
      const selfie =
        typeof data.selfie === "object" && data.selfie !== null
          ? (data.selfie as Record<string, unknown>)
          : null;
      const idCheck =
        typeof data.id === "object" && data.id !== null
          ? (data.id as Record<string, unknown>)
          : null;
      const overallStatus =
        typeof body.status === "boolean" ? body.status : null;
      const effectiveStatus =
        overallStatus === false &&
        mapProviderStatus(status) === "approved"
          ? "failed"
          : status;
      return {
        eventId: typeof body.event_id === "string" ? body.event_id : null,
        reference,
        eventType:
          typeof body.event_type === "string"
            ? body.event_type
            : "kyc.verification",
        status: {
          status: effectiveStatus,
          livenessPassed:
            typeof body.liveness_passed === "boolean"
              ? body.liveness_passed
              : typeof selfie?.status === "boolean"
                ? selfie.status
                : null,
          identityMatched:
            typeof body.identity_matched === "boolean"
              ? body.identity_matched
              : typeof idCheck?.status === "boolean"
                ? idCheck.status
                : null,
          reason:
            typeof body.reason === "string"
              ? body.reason
              : effectiveStatus === "failed"
                ? "verification_failed"
                : null,
        },
      };
    },
  };
}
