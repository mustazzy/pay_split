import type { KycStatus } from "@/lib/onboarding/steps";
import {
  KYC_STATUS_LABELS,
  nextStepForKycStatus,
  reasonMessage,
} from "@/lib/kyc/status";

export interface RestrictedActionCopyInput {
  status: KycStatus;
  actionMessage?: string | null;
  nextStep?: string | null;
  /** Human label for the blocked action, e.g. "split rules". */
  actionName?: string;
}

export interface RestrictedActionCopy {
  statusLabel: string;
  title: string;
  whyLocked: string;
  nextStep: string;
  ctaLabel: string;
  ctaHref: string;
}

const DEFAULT_WHY: Record<KycStatus, string> = {
  not_started:
    "Your identity isn't verified yet. Financial features stay locked until your identity is approved.",
  in_progress:
    "Your identity verification is still in progress. Finish the remaining checks to unlock financial features.",
  pending_review:
    "Your identity check is still being reviewed. Financial features stay locked until the review is approved.",
  action_required:
    "Your identity verification needs another step before it can be approved.",
  rejected:
    "Your identity verification wasn't approved, so financial features stay locked.",
  reverification_required:
    "Your previous verification can no longer be used. Verify your identity again to restore access.",
  approved: "",
};

const CTA_LABEL: Record<KycStatus, string> = {
  not_started: "Verify identity",
  in_progress: "Continue verification",
  pending_review: "View verification status",
  action_required: "Continue verification",
  rejected: "Try verification again",
  reverification_required: "Start re-verification",
  approved: "View verification status",
};

/**
 * Plain-language explanation for any restricted financial action blocked by
 * the KYC gate: current status, why it is locked and the next step. Returns
 * null for approved users, who are not locked out.
 */
export function getRestrictedActionCopy(
  input: RestrictedActionCopyInput,
): RestrictedActionCopy | null {
  if (input.status === "approved") return null;

  const statusLabel = KYC_STATUS_LABELS[input.status];
  const actionName = input.actionName?.trim() || "financial features";
  const why =
    input.actionMessage?.trim() ||
    reasonMessage(null, DEFAULT_WHY[input.status]);
  const nextStep =
    input.nextStep?.trim() ||
    nextStepForKycStatus(input.status) ||
    "Complete your identity verification.";

  return {
    statusLabel,
    title: `Verify your identity to use ${actionName}`,
    whyLocked: `Identity status: ${statusLabel}. ${why}`,
    nextStep,
    ctaLabel: CTA_LABEL[input.status],
    ctaHref: "/onboarding/identity",
  };
}
