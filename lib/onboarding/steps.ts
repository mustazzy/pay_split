import {
  maskEmail,
  maskIdentifierLabel,
  maskPhoneE164,
} from "@/lib/onboarding/mask";
import { getCountry } from "@/lib/profile/countries";

export type KycStatus =
  | "not_started"
  | "in_progress"
  | "pending_review"
  | "action_required"
  | "approved"
  | "rejected"
  | "reverification_required";

export type LivenessStatus =
  | "not_started"
  | "pending"
  | "passed"
  | "failed"
  | "action_required";

export type KycIdType = "bvn" | "nin" | "international";

export const KYC_STATUS_LABELS: Record<KycStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  pending_review: "Pending review",
  action_required: "Action required",
  approved: "Approved",
  rejected: "Rejected",
  reverification_required: "Re-verification required",
};

export const LIVENESS_STATUS_LABELS: Record<LivenessStatus, string> = {
  not_started: "Not started",
  pending: "Pending",
  passed: "Passed",
  failed: "Failed",
  action_required: "Action required",
};

export type OnboardingStepKey = "email" | "profile" | "identity";

export type OnboardingStepState =
  | "completed"
  | "action_required"
  | "in_progress"
  | "pending_review"
  | "rejected"
  | "reverification_required"
  | "locked";

export interface OnboardingStep {
  key: OnboardingStepKey;
  title: string;
  description: string;
  complete: boolean;
  state: OnboardingStepState;
  statusLabel: string;
  promptTitle: string | null;
  promptDescription: string | null;
  actionLabel: string | null;
  actionHref: string | null;
  secondaryActionLabel: string | null;
  secondaryActionHref: string | null;
  /** Masked supporting detail (never raw personal data). */
  detail: string | null;
}

export interface OnboardingProfileInput {
  countryCode: string | null;
  countryName: string | null;
  phoneE164: string | null;
  kycStatus: KycStatus;
}

export interface LatestKycInput {
  idType: KycIdType;
  idLast4: string;
  status: KycStatus;
  livenessStatus: LivenessStatus;
}

export interface OnboardingInput {
  email: string;
  emailVerified: boolean;
  profile: OnboardingProfileInput;
  latestKyc: LatestKycInput | null;
}

export interface OnboardingStatusView {
  overallStatus: KycStatus;
  overallLabel: string;
  complete: boolean;
  completedCount: number;
  totalCount: number;
  currentStep: OnboardingStepKey | null;
  /** Keys of every incomplete step, in onboarding order. */
  prompts: OnboardingStepKey[];
  steps: OnboardingStep[];
  masked: {
    email: string;
    phone: string | null;
    identity: string | null;
  };
  kyc: {
    status: KycStatus;
    statusLabel: string;
    livenessStatus: LivenessStatus;
    livenessLabel: string;
    idType: KycIdType | null;
    maskedIdentifier: string | null;
  };
}

export function isProfileComplete(
  profile: Pick<OnboardingProfileInput, "countryCode" | "phoneE164">,
): boolean {
  return Boolean(getCountry(profile.countryCode) && profile.phoneE164);
}

function buildEmailStep(
  emailVerified: boolean,
  maskedEmailValue: string,
): OnboardingStep {
  if (emailVerified) {
    return {
      key: "email",
      title: "Email verification",
      description: "Your email address is confirmed.",
      complete: true,
      state: "completed",
      statusLabel: "Verified",
      promptTitle: null,
      promptDescription: null,
      actionLabel: null,
      actionHref: null,
      secondaryActionLabel: null,
      secondaryActionHref: null,
      detail: maskedEmailValue,
    };
  }
  return {
    key: "email",
    title: "Email verification",
    description: "Open the verification link we sent to your inbox.",
    complete: false,
    state: "action_required",
    statusLabel: "Not verified",
    promptTitle: "Verify your email address",
    promptDescription:
      "Open the verification link we sent to your inbox to activate your account.",
    actionLabel: "Verify email",
    actionHref: "/verify-email",
    secondaryActionLabel: null,
    secondaryActionHref: null,
    detail: maskedEmailValue,
  };
}

function buildProfileStep(
  profile: OnboardingProfileInput,
  emailVerified: boolean,
): OnboardingStep {
  const complete = isProfileComplete(profile);
  const country = getCountry(profile.countryCode);
  const maskedPhone = maskPhoneE164(profile.phoneE164);

  if (complete) {
    return {
      key: "profile",
      title: "Profile setup",
      description: "Your country and phone number are saved.",
      complete: true,
      state: "completed",
      statusLabel: "Complete",
      promptTitle: null,
      promptDescription: null,
      actionLabel: null,
      actionHref: null,
      secondaryActionLabel: "Edit profile",
      secondaryActionHref: "/onboarding/profile",
      detail:
        [country?.name ?? profile.countryName, maskedPhone]
          .filter(Boolean)
          .join(" · ") || null,
    };
  }

  if (!emailVerified) {
    return {
      key: "profile",
      title: "Profile setup",
      description: "Verify your email first to unlock profile setup.",
      complete: false,
      state: "locked",
      statusLabel: "Locked",
      promptTitle: null,
      promptDescription: null,
      actionLabel: null,
      actionHref: null,
      secondaryActionLabel: null,
      secondaryActionHref: null,
      detail: maskedPhone,
    };
  }

  return {
    key: "profile",
    title: "Profile setup",
    description:
      "Add your country and phone number so we can apply the right identity checks.",
    complete: false,
    state: "action_required",
    statusLabel: "Not started",
    promptTitle: "Finish setting up your profile",
    promptDescription:
      "Add your country and phone number so we can apply the right identity verification to your account.",
    actionLabel: "Set up profile",
    actionHref: "/onboarding/profile",
    secondaryActionLabel: null,
    secondaryActionHref: null,
    detail: maskedPhone,
  };
}

function buildIdentityStep(
  input: OnboardingInput,
  profileComplete: boolean,
  maskedIdentity: string | null,
): OnboardingStep {
  const kycStatus = input.profile.kycStatus;
  const country = getCountry(input.profile.countryCode);

  const base = {
    key: "identity" as const,
    title: "Identity verification",
    secondaryActionLabel: null,
    secondaryActionHref: null,
    detail: maskedIdentity,
  };

  if (kycStatus === "approved") {
    const complete = profileComplete && input.emailVerified;
    if (complete) {
      return {
        ...base,
        description:
          "Your identity is verified. Financial features are unlocked.",
        complete: true,
        state: "completed",
        statusLabel: "Approved",
        promptTitle: null,
        promptDescription: null,
        actionLabel: null,
        actionHref: null,
      };
    }
    // Inconsistent state (approved KYC before profile/email): do not treat
    // onboarding as complete; fall through to the locked state below.
  }

  if (!input.emailVerified || !profileComplete) {
    return {
      ...base,
      description:
        "Complete your email and profile setup first so we know which checks apply.",
      complete: false,
      state: "locked",
      statusLabel: "Locked",
      promptTitle: null,
      promptDescription: null,
      actionLabel: null,
      actionHref: null,
    };
  }

  const nigeriaCopy =
    country?.code === "NG" || country?.kycPath === "nigeria"
      ? "Choose BVN or NIN and complete a quick liveness check to unlock your salary account."
      : "Complete the identity check configured for your country to unlock your salary account.";

  switch (kycStatus) {
    case "in_progress":
      return {
        ...base,
        description: "Your identity verification is in progress.",
        complete: false,
        state: "in_progress",
        statusLabel: KYC_STATUS_LABELS.in_progress,
        promptTitle: "Continue identity verification",
        promptDescription:
          "Pick up where you left off. Your saved progress is kept.",
        actionLabel: "Continue verification",
        actionHref: "/onboarding/identity",
      };
    case "pending_review":
      return {
        ...base,
        description: "Your identity check is with our verification partner.",
        complete: false,
        state: "pending_review",
        statusLabel: KYC_STATUS_LABELS.pending_review,
        promptTitle: "Identity check pending review",
        promptDescription:
          "We're waiting for the verification result. You'll be notified when there's an update.",
        actionLabel: "View verification status",
        actionHref: "/onboarding/identity",
      };
    case "action_required":
      return {
        ...base,
        description: "More information is needed to finish your identity check.",
        complete: false,
        state: "action_required",
        statusLabel: KYC_STATUS_LABELS.action_required,
        promptTitle: "More information needed",
        promptDescription:
          "Your identity verification needs an update before it can be approved.",
        actionLabel: "Continue verification",
        actionHref: "/onboarding/identity",
      };
    case "rejected":
      return {
        ...base,
        description: "Your identity verification wasn't approved.",
        complete: false,
        state: "rejected",
        statusLabel: KYC_STATUS_LABELS.rejected,
        promptTitle: "Identity verification wasn't approved",
        promptDescription:
          "Review the next steps to try again or contact support.",
        actionLabel: "Review next steps",
        actionHref: "/onboarding/identity",
      };
    case "reverification_required":
      return {
        ...base,
        description: "We need you to verify your identity again.",
        complete: false,
        state: "reverification_required",
        statusLabel: KYC_STATUS_LABELS.reverification_required,
        promptTitle: "Verify your identity again",
        promptDescription:
          "Your previous verification can no longer be used. Complete verification again to restore access.",
        actionLabel: "Start re-verification",
        actionHref: "/onboarding/identity",
      };
    case "not_started":
    case "approved":
    default:
      return {
        ...base,
        description: "Verify your identity to unlock your salary account.",
        complete: false,
        state: "action_required",
        statusLabel: KYC_STATUS_LABELS.not_started,
        promptTitle: "Verify your identity",
        promptDescription: nigeriaCopy,
        actionLabel: "Verify identity",
        actionHref: "/onboarding/identity",
      };
  }
}

/**
 * Pure onboarding computation: takes account, profile and latest KYC facts
 * and returns ordered steps, the current step, prompts and masked details.
 */
export function computeOnboarding(input: OnboardingInput): OnboardingStatusView {
  const maskedEmailValue = maskEmail(input.email);
  const maskedPhone = maskPhoneE164(input.profile.phoneE164);
  const maskedIdentity = input.latestKyc
    ? maskIdentifierLabel(input.latestKyc.idType, input.latestKyc.idLast4)
    : null;

  const profileComplete = isProfileComplete(input.profile);
  const emailStep = buildEmailStep(input.emailVerified, maskedEmailValue);
  const profileStep = buildProfileStep(input.profile, input.emailVerified);
  const identityStep = buildIdentityStep(input, profileComplete, maskedIdentity);
  const steps = [emailStep, profileStep, identityStep];

  const complete = steps.every((step) => step.complete);
  const completedCount = steps.filter((step) => step.complete).length;
  const prompts = steps.filter((step) => !step.complete).map((step) => step.key);
  const actionable = steps.find(
    (step) => !step.complete && step.promptTitle && step.actionHref,
  );
  const currentStep =
    actionable?.key ?? steps.find((step) => !step.complete)?.key ?? null;

  const kycStatus = input.profile.kycStatus;
  let overallStatus: KycStatus;
  if (complete) {
    overallStatus = "approved";
  } else if (!input.emailVerified && !profileComplete && kycStatus === "not_started") {
    overallStatus = "not_started";
  } else if (profileComplete && kycStatus === "rejected") {
    overallStatus = "rejected";
  } else if (profileComplete && kycStatus === "reverification_required") {
    overallStatus = "reverification_required";
  } else if (profileComplete && kycStatus === "action_required") {
    overallStatus = "action_required";
  } else if (profileComplete && kycStatus === "pending_review") {
    overallStatus = "pending_review";
  } else {
    overallStatus = "in_progress";
  }

  const livenessStatus = input.latestKyc?.livenessStatus ?? "not_started";

  return {
    overallStatus,
    overallLabel: KYC_STATUS_LABELS[overallStatus],
    complete,
    completedCount,
    totalCount: steps.length,
    currentStep,
    prompts,
    steps,
    masked: {
      email: maskedEmailValue,
      phone: maskedPhone,
      identity: maskedIdentity,
    },
    kyc: {
      status: kycStatus,
      statusLabel: KYC_STATUS_LABELS[kycStatus],
      livenessStatus,
      livenessLabel: LIVENESS_STATUS_LABELS[livenessStatus],
      idType: input.latestKyc?.idType ?? null,
      maskedIdentifier: maskedIdentity,
    },
  };
}
