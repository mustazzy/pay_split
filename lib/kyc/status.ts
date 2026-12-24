import {
  KYC_STATUS_LABELS,
  LIVENESS_STATUS_LABELS,
  type KycStatus,
  type LivenessStatus,
} from "@/lib/onboarding/steps";

export { KYC_STATUS_LABELS, LIVENESS_STATUS_LABELS };
export type { KycStatus, LivenessStatus };

export type KycStage =
  | "awaiting_code"
  | "awaiting_liveness"
  | "pending_review"
  | "complete"
  | "action_required"
  | "rejected"
  | "reverification_required";

/**
 * Normalised provider-agnostic status update. Provider adapters translate
 * Dojah payloads/statuses into this shape; only `lib/kyc/status.ts` and the
 * service translate it into our persisted KYC state machine.
 */
export interface ProviderStatusEvent {
  /** Raw provider status label or an internal status value. */
  status: string;
  livenessPassed?: boolean | null;
  identityMatched?: boolean | null;
  reason?: string | null;
}

export interface MappedProviderStatus {
  status: KycStatus;
  livenessStatus: LivenessStatus;
  actionReason: string | null;
  failureReason: string | null;
}

const STATUS_ALIASES: Record<string, KycStatus> = {
  not_started: "not_started",
  "not started": "not_started",
  draft: "not_started",
  ongoing: "in_progress",
  in_progress: "in_progress",
  "in progress": "in_progress",
  processing: "in_progress",
  started: "in_progress",
  pending: "pending_review",
  pending_review: "pending_review",
  "pending review": "pending_review",
  under_review: "pending_review",
  "under review": "pending_review",
  manual_review: "pending_review",
  "manual review": "pending_review",
  awaiting_review: "pending_review",
  action_required: "action_required",
  "action required": "action_required",
  requires_action: "action_required",
  additional_information_required: "action_required",
  information_required: "action_required",
  abandoned: "action_required",
  expired: "action_required",
  completed: "approved",
  approved: "approved",
  verified: "approved",
  successful: "approved",
  succeeded: "approved",
  failed: "rejected",
  rejected: "rejected",
  declined: "rejected",
  denied: "rejected",
  reverification_required: "reverification_required",
  "re-verification required": "reverification_required",
  recheck_required: "reverification_required",
  "recheck required": "reverification_required",
  re_verification_required: "reverification_required",
};

/** Map a provider or internal status label to our canonical KYC status. */
export function mapProviderStatus(rawStatus: string | null | undefined): KycStatus {
  if (!rawStatus) return "in_progress";
  const key = rawStatus.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const direct = STATUS_ALIASES[key] ?? STATUS_ALIASES[rawStatus.trim().toLowerCase()];
  if (direct) return direct;
  // Unknown statuses must never be treated as approved.
  return "in_progress";
}

export function isApprovedStatus(status: KycStatus): boolean {
  return status === "approved";
}

/**
 * Convert a provider status event into the persisted KYC status, liveness
 * status and reason fields. Approval requires both identity match and
 * liveness not explicitly failing.
 */
export function mapProviderStatusEvent(
  event: ProviderStatusEvent,
): MappedProviderStatus {
  const mapped = mapProviderStatus(event.status);
  const livenessExplicitFalse = event.livenessPassed === false;
  const identityExplicitFalse = event.identityMatched === false;
  const reason = event.reason ? sanitizeReason(event.reason) : null;

  const deriveLiveness = (fallback: LivenessStatus): LivenessStatus => {
    if (event.livenessPassed === true) return "passed";
    if (event.livenessPassed === false) return "failed";
    return fallback;
  };

  switch (mapped) {
    case "approved": {
      if (identityExplicitFalse) {
        return {
          status: "rejected",
          livenessStatus: deriveLiveness("failed"),
          actionReason: null,
          failureReason: reason ?? "face_mismatch",
        };
      }
      if (livenessExplicitFalse) {
        return {
          status: "action_required",
          livenessStatus: "failed",
          actionReason: reason ?? "liveness_check_failed",
          failureReason: null,
        };
      }
      return {
        status: "approved",
        livenessStatus: "passed",
        actionReason: null,
        failureReason: null,
      };
    }
    case "rejected":
      return {
        status: "rejected",
        livenessStatus: deriveLiveness("failed"),
        actionReason: null,
        failureReason: reason ?? "verification_failed",
      };
    case "pending_review":
      return {
        status: "pending_review",
        livenessStatus: deriveLiveness("pending"),
        actionReason: null,
        failureReason: null,
      };
    case "action_required":
      return {
        status: "action_required",
        livenessStatus: deriveLiveness("action_required"),
        actionReason: reason ?? "additional_information_required",
        failureReason: null,
      };
    case "reverification_required":
      return {
        status: "reverification_required",
        livenessStatus: "not_started",
        actionReason: "reverification_required",
        failureReason: null,
      };
    case "in_progress":
      return {
        status: "in_progress",
        livenessStatus: deriveLiveness("not_started"),
        actionReason: null,
        failureReason: null,
      };
    case "not_started":
    default:
      return {
        status: "in_progress",
        livenessStatus: deriveLiveness("not_started"),
        actionReason: null,
        failureReason: null,
      };
  }
}

/**
 * Allowed transitions for the persisted KYC status (PLAN.md §6.5).
 * Re-applying the same status is treated as an idempotent no-op by callers.
 */
const ALLOWED_TRANSITIONS: Record<KycStatus, ReadonlySet<KycStatus>> = {
  not_started: new Set([
    "in_progress",
    "pending_review",
    "action_required",
    "approved",
    "rejected",
  ]),
  in_progress: new Set([
    "pending_review",
    "action_required",
    "approved",
    "rejected",
  ]),
  pending_review: new Set([
    "approved",
    "action_required",
    "rejected",
    "in_progress",
  ]),
  action_required: new Set([
    "in_progress",
    "pending_review",
    "approved",
    "rejected",
  ]),
  approved: new Set(["reverification_required"]),
  rejected: new Set(["in_progress", "pending_review", "approved"]),
  reverification_required: new Set([
    "in_progress",
    "pending_review",
    "approved",
    "rejected",
  ]),
};

export function canTransitionKycStatus(
  from: KycStatus,
  to: KycStatus,
): boolean {
  if (from === to) return true;
  return ALLOWED_TRANSITIONS[from].has(to);
}

/** Whether the state machine allows moving from one status to another. */
export function assertKycTransition(from: KycStatus, to: KycStatus): void {
  if (!canTransitionKycStatus(from, to)) {
    throw new Error(`Invalid KYC status transition: ${from} → ${to}`);
  }
}

export function sanitizeReason(
  reason: string | null | undefined,
  fallback = "verification_required",
): string {
  if (!reason) return fallback;
  const cleaned = reason
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  return cleaned.length > 0 ? cleaned : fallback;
}

const REASON_MESSAGES: Record<string, string> = {
  liveness_check_failed:
    "We couldn't confirm your liveness check. Make sure your face is well lit and try again.",
  face_mismatch:
    "The selfie didn't match the photo on your ID. Try again in good lighting or use a different ID.",
  additional_information_required:
    "We need a little more information before we can finish verifying your identity.",
  information_required:
    "We need a little more information before we can finish verifying your identity.",
  manual_review:
    "Your details are with our verification team for review. We'll update you when the review is complete.",
  reverification_required:
    "Your previous verification can no longer be used. Please verify your identity again to restore access.",
  verification_failed:
    "Your identity verification wasn't approved. Start a new verification when you're ready.",
  verification_required:
    "Complete your identity verification to unlock financial features.",
};

export function reasonMessage(
  reason: string | null | undefined,
  fallback = "Complete your identity verification to continue.",
): string {
  if (!reason) return fallback;
  return REASON_MESSAGES[reason] ?? fallback;
}

export function nextStepForKycStatus(
  status: KycStatus,
  stage?: KycStage | null,
): string | null {
  switch (status) {
    case "approved":
      return null;
    case "pending_review":
      return "We'll let you know when the review is complete.";
    case "not_started":
      return "Start identity verification to unlock your salary account.";
    case "in_progress":
      if (stage === "awaiting_code") {
        return "Enter the verification code we sent to your phone.";
      }
      if (stage === "awaiting_liveness") {
        return "Complete a quick liveness check to finish verifying your identity.";
      }
      return "Continue your identity verification.";
    case "action_required":
      return "Follow the next step to finish verifying your identity.";
    case "rejected":
      return "Start a new verification when you're ready to try again.";
    case "reverification_required":
      return "Start a new verification to restore access.";
    default:
      return "Complete your identity verification.";
  }
}

export function stageForStatus(
  status: KycStatus,
  codeVerified: boolean,
  requiresLiveness: boolean,
): KycStage {
  switch (status) {
    case "approved":
      return "complete";
    case "pending_review":
      return "pending_review";
    case "action_required":
      return codeVerified && requiresLiveness
        ? "awaiting_liveness"
        : "action_required";
    case "rejected":
      return "rejected";
    case "reverification_required":
      return "reverification_required";
    case "in_progress":
      return codeVerified
        ? requiresLiveness
          ? "awaiting_liveness"
          : "pending_review"
        : "awaiting_code";
    case "not_started":
    default:
      return "awaiting_code";
  }
}
