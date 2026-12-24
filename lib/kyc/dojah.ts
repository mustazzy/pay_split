import "server-only";
import type {
  KycProvider,
  ProviderCodeSendResult,
  ProviderCodeVerifyResult,
  ProviderIdentityInput,
  ProviderIdentityResult,
  ProviderLivenessInput,
  ProviderWebhookEvent,
} from "@/lib/kyc/provider-types";
import { KycProviderError } from "@/lib/kyc/provider-types";
import {
  mapProviderStatus,
  type ProviderStatusEvent,
} from "@/lib/kyc/status";
import {
  verifyDojahWebhookSignature,
  type DojahSignatureConfig,
} from "@/lib/kyc/webhook-signature";

export interface DojahConfig extends DojahSignatureConfig {
  baseUrl: string;
  apiKey?: string;
  appId?: string;
  otpSenderId: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface CreateDojahProviderOptions {
  baseUrl: string;
  apiKey?: string;
  appId?: string;
  webhookSecret?: string;
  otpSenderId?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asEntity(body: unknown): Record<string, unknown> | null {
  if (!isRecord(body)) return null;
  if (isRecord(body.entity)) return body.entity;
  return body;
}

const OTP_EXPIRY_MINUTES = 10;

/**
 * Dojah adapter (sandbox: https://sandbox.dojah.io). All provider-specific
 * shapes stay here; auth headers are sent exactly as documented (secret key
 * in `Authorization` with no Bearer prefix, plus `AppId`).
 */
export function createDojahProvider(
  options: CreateDojahProviderOptions,
): KycProvider {
  const config: DojahConfig = {
    baseUrl: options.baseUrl.replace(/\/+$/, ""),
    apiKey: options.apiKey,
    appId: options.appId,
    webhookSecret: options.webhookSecret,
    otpSenderId: options.otpSenderId ?? "Dojah",
    timeoutMs: options.timeoutMs ?? 15_000,
    fetchImpl: options.fetchImpl ?? fetch,
  };

  const isConfigured = () =>
    Boolean(config.baseUrl && config.apiKey && config.appId);

  async function request(
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<{ status: number; body: unknown }> {
    if (!isConfigured()) {
      throw new KycProviderError("not_configured");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await (config.fetchImpl ?? fetch)(
        `${config.baseUrl}${path}`,
        {
          method: init.method ?? "GET",
          headers: {
            Authorization: config.apiKey as string,
            AppId: config.appId as string,
            ...(init.body !== undefined
              ? { "Content-Type": "application/json" }
              : {}),
          },
          body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
          signal: controller.signal,
          cache: "no-store",
        },
      );
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      return { status: response.status, body };
    } catch (error) {
      if (error instanceof KycProviderError) throw error;
      throw new KycProviderError("network_error");
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    name: "dojah",
    requiresVerificationCode: false,
    isConfigured,

    async verifyIdentity(
      input: ProviderIdentityInput,
    ): Promise<ProviderIdentityResult> {
      if (input.idType === "international") {
        // International fields are captured for manual review; the direct
        // Dojah endpoints configured for this app cover NG BVN/NIN.
        return { outcome: "manual_review", reason: "manual_review" };
      }

      const path =
        input.idType === "bvn"
          ? `/api/v1/kyc/bvn?bvn=${encodeURIComponent(input.identifier)}`
          : `/api/v1/kyc/nin?nin=${encodeURIComponent(input.identifier)}`;
      const { status, body } = await request(path);

      if (status === 400 || status === 404) {
        return { outcome: "not_found", reason: "identifier_not_found" };
      }
      if (status < 200 || status >= 300) {
        throw new KycProviderError(`dojah_status_${status}`);
      }

      const entity = asEntity(body);
      if (!entity) {
        return { outcome: "not_found", reason: "identifier_not_found" };
      }
      if (input.idType === "bvn") {
        const bvn = entity.bvn;
        if (isRecord(bvn)) {
          if (bvn.status === false) {
            return { outcome: "mismatch", reason: "identity_mismatch" };
          }
        }
      }
      return { outcome: "matched" };
    },

    async sendCode(input): Promise<ProviderCodeSendResult> {
      const destination = input.destination.replace(/^\+/, "").replace(/\D/g, "");
      const { status, body } = await request("/api/v1/messaging/otp", {
        method: "POST",
        body: {
          sender_id: config.otpSenderId,
          destination,
          channel: "sms",
          length: 6,
          expiry: OTP_EXPIRY_MINUTES,
        },
      });
      if (status < 200 || status >= 300) {
        throw new KycProviderError(`dojah_status_${status}`);
      }
      const entity = asEntity(body);
      const reference =
        entity && typeof entity.reference_id === "string"
          ? entity.reference_id
          : null;
      if (!reference) {
        throw new KycProviderError("dojah_missing_otp_reference");
      }
      return {
        reference,
        expiresAt: new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000),
      };
    },

    async verifyCode(input): Promise<ProviderCodeVerifyResult> {
      const params = new URLSearchParams({
        code: input.code,
        reference_id: input.reference,
      });
      const { status, body } = await request(
        `/api/v1/messaging/otp/validate?${params.toString()}`,
      );
      if (status === 422) {
        return { valid: false, expired: true };
      }
      if (status === 400) {
        return { valid: false };
      }
      if (status < 200 || status >= 300) {
        throw new KycProviderError(`dojah_status_${status}`);
      }
      const entity = asEntity(body);
      return { valid: entity?.valid === true };
    },

    async verifyLiveness(
      input: ProviderLivenessInput,
    ): Promise<ProviderStatusEvent> {
      const liveness = await request("/api/v1/ml/liveness", {
        method: "POST",
        body: { image: input.selfieImage },
      });
      if (liveness.status === 400 || liveness.status === 422) {
        return {
          status: "action_required",
          livenessPassed: false,
          reason: "liveness_check_failed",
        };
      }
      if (liveness.status < 200 || liveness.status >= 300) {
        throw new KycProviderError(`dojah_status_${liveness.status}`);
      }
      const livenessEntity = asEntity(liveness.body);
      const livenessData = isRecord(livenessEntity?.liveness)
        ? livenessEntity.liveness
        : null;
      if (livenessData?.liveness_check !== true) {
        return {
          status: "action_required",
          livenessPassed: false,
          reason: "liveness_check_failed",
        };
      }

      if (input.idType === "international") {
        return {
          status: "pending_review",
          livenessPassed: true,
          reason: "manual_review",
        };
      }

      const verifyPath =
        input.idType === "bvn"
          ? "/api/v1/kyc/bvn/verify"
          : "/api/v1/kyc/nin/verify";
      const verify = await request(verifyPath, {
        method: "POST",
        body: {
          [input.idType]: input.identifier,
          selfie_image: input.selfieImage,
          threshold: 90,
        },
      });
      if (verify.status === 400 || verify.status === 422) {
        return {
          status: "action_required",
          livenessPassed: true,
          identityMatched: false,
          reason: "verification_resubmit_required",
        };
      }
      if (verify.status < 200 || verify.status >= 300) {
        throw new KycProviderError(`dojah_status_${verify.status}`);
      }
      const verifyEntity = asEntity(verify.body);
      const selfie = isRecord(verifyEntity?.selfie_verification)
        ? verifyEntity.selfie_verification
        : null;
      if (!selfie) {
        return {
          status: "pending_review",
          livenessPassed: true,
          reason: "manual_review",
        };
      }
      if (selfie.match === true) {
        return {
          status: "approved",
          livenessPassed: true,
          identityMatched: true,
        };
      }
      return {
        status: "rejected",
        livenessPassed: true,
        identityMatched: false,
        reason: "face_mismatch",
      };
    },

    async getVerification(input): Promise<ProviderStatusEvent | null> {
      const params = new URLSearchParams({ reference_id: input.reference });
      const { status, body } = await request(
        `/api/v1/kyc/verification?${params.toString()}`,
      );
      if (status === 404) return null;
      if (status < 200 || status >= 300) {
        throw new KycProviderError(`dojah_status_${status}`);
      }
      if (!isRecord(body)) return null;
      const statusLabel =
        typeof body.verification_status === "string"
          ? body.verification_status
          : typeof body.status === "string"
            ? body.status
            : null;
      if (!statusLabel) return null;
      const overallStatus =
        typeof body.status === "boolean" ? body.status : null;
      const data = isRecord(body.data) ? body.data : {};
      const selfie = isRecord(data.selfie) ? data.selfie : null;
      const idCheck = isRecord(data.id) ? data.id : null;
      const livenessPassed =
        typeof selfie?.status === "boolean" ? selfie.status : null;
      const identityMatched =
        typeof idCheck?.status === "boolean" ? idCheck.status : null;
      // "Completed" only means the session ended; the top-level `status`
      // boolean says whether it actually passed.
      const effectiveStatus =
        overallStatus === false &&
        mapProviderStatus(statusLabel) === "approved"
          ? "failed"
          : statusLabel;
      return {
        status: effectiveStatus,
        livenessPassed,
        identityMatched,
        reason:
          effectiveStatus === "failed" ? "verification_failed" : null,
      };
    },

    verifyWebhook(rawBody, headers) {
      return verifyDojahWebhookSignature(rawBody, headers, {
        apiKey: config.apiKey,
        webhookSecret: config.webhookSecret,
      });
    },

    parseWebhook(rawBody): ProviderWebhookEvent | null {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return null;
      }
      if (!isRecord(parsed)) return null;
      const reference =
        typeof parsed.reference_id === "string" ? parsed.reference_id : null;
      const statusLabel =
        typeof parsed.verification_status === "string"
          ? parsed.verification_status
          : typeof parsed.status === "string"
            ? parsed.status
            : null;
      if (!reference || !statusLabel) return null;

      const data = isRecord(parsed.data) ? parsed.data : {};
      const selfie = isRecord(data.selfie) ? data.selfie : null;
      const idCheck = isRecord(data.id) ? data.id : null;
      const governmentData = isRecord(data.government_data)
        ? data.government_data
        : null;
      const overallStatus =
        typeof parsed.status === "boolean" ? parsed.status : null;
      const livenessPassed =
        typeof parsed.liveness_passed === "boolean"
          ? parsed.liveness_passed
          : typeof selfie?.status === "boolean"
            ? selfie.status
            : null;
      const identityMatched =
        typeof parsed.identity_matched === "boolean"
          ? parsed.identity_matched
          : typeof idCheck?.status === "boolean"
            ? idCheck.status
            : typeof governmentData?.status === "boolean"
              ? governmentData.status
              : null;
      // Dojah's `Completed` means the flow finished, not that it passed. A
      // false top-level `status` must never become an approval.
      const effectiveStatus =
        overallStatus === false &&
        mapProviderStatus(statusLabel) === "approved"
          ? "failed"
          : statusLabel;

      return {
        eventId: typeof parsed.event_id === "string" ? parsed.event_id : null,
        reference,
        eventType:
          typeof parsed.event_type === "string"
            ? parsed.event_type
            : "kyc.verification",
        status: {
          status: effectiveStatus,
          livenessPassed,
          identityMatched,
          reason:
            typeof parsed.reason === "string"
              ? parsed.reason
              : effectiveStatus === "failed"
                ? "verification_failed"
                : null,
        },
      };
    },
  };
}
