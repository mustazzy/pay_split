import { describe, expect, it } from "vitest";
import {
  computeOnboarding,
  isProfileComplete,
  type KycStatus,
  type OnboardingInput,
  type OnboardingStepKey,
} from "@/lib/onboarding/steps";

const verifiedEmail = "ada.lovelace@example.com";

function makeInput(overrides: Partial<OnboardingInput> = {}): OnboardingInput {
  return {
    email: verifiedEmail,
    emailVerified: true,
    profile: {
      countryCode: null,
      countryName: null,
      phoneE164: null,
      kycStatus: "not_started",
    },
    latestKyc: null,
    ...overrides,
  };
}

function withProfile(
  overrides: Partial<OnboardingInput["profile"]> = {},
): OnboardingInput["profile"] {
  return {
    countryCode: "NG",
    countryName: "Nigeria",
    phoneE164: "+2348012345678",
    kycStatus: "not_started",
    ...overrides,
  };
}

function stepKeys(input: OnboardingInput): OnboardingStepKey[] {
  return computeOnboarding(input).steps.map((step) => step.key);
}

describe("isProfileComplete", () => {
  it("requires a supported country and a saved phone", () => {
    expect(
      isProfileComplete({ countryCode: "NG", phoneE164: "+2348012345678" }),
    ).toBe(true);
    expect(isProfileComplete({ countryCode: null, phoneE164: null })).toBe(
      false,
    );
    expect(
      isProfileComplete({ countryCode: "XX", phoneE164: "+2348012345678" }),
    ).toBe(false);
    expect(
      isProfileComplete({ countryCode: "NG", phoneE164: null }),
    ).toBe(false);
  });
});

describe("computeOnboarding", () => {
  it("keeps the onboarding order and shows profile setup after email verification", () => {
    const view = computeOnboarding(makeInput());

    expect(stepKeys(makeInput())).toEqual(["email", "profile", "identity"]);
    expect(view.complete).toBe(false);
    expect(view.completedCount).toBe(1);
    expect(view.totalCount).toBe(3);
    expect(view.currentStep).toBe("profile");
    expect(view.prompts).toEqual(["profile", "identity"]);
    expect(view.overallStatus).toBe("in_progress");
    expect(view.overallLabel).toBe("In progress");

    const [email, profile, identity] = view.steps;
    expect(email).toMatchObject({
      key: "email",
      complete: true,
      state: "completed",
      statusLabel: "Verified",
      promptTitle: null,
      actionHref: null,
      detail: `ad${"•".repeat(10)}@example.com`,
    });
    expect(profile).toMatchObject({
      key: "profile",
      complete: false,
      state: "action_required",
      statusLabel: "Not started",
      promptTitle: "Finish setting up your profile",
      actionLabel: "Set up profile",
      actionHref: "/onboarding/profile",
      secondaryActionHref: null,
      detail: null,
    });
    expect(identity).toMatchObject({
      key: "identity",
      complete: false,
      state: "locked",
      statusLabel: "Locked",
      promptTitle: null,
      promptDescription: null,
      actionLabel: null,
      actionHref: null,
    });
    expect(view.masked).toEqual({
      email: `ad${"•".repeat(10)}@example.com`,
      phone: null,
      identity: null,
    });
    expect(view.kyc).toEqual({
      status: "not_started",
      statusLabel: "Not started",
      livenessStatus: "not_started",
      livenessLabel: "Not started",
      idType: null,
      maskedIdentifier: null,
    });
  });

  it("prompts identity verification for a Nigerian profile and preserves completed profile", () => {
    const input = makeInput({ profile: withProfile() });
    const view = computeOnboarding(input);

    expect(view.complete).toBe(false);
    expect(view.completedCount).toBe(2);
    expect(view.currentStep).toBe("identity");
    expect(view.prompts).toEqual(["identity"]);
    expect(view.masked.phone).toBe("+234 80••••••78");

    const [email, profile, identity] = view.steps;
    expect(email.complete).toBe(true);
    expect(profile).toMatchObject({
      complete: true,
      state: "completed",
      statusLabel: "Complete",
      promptTitle: null,
      actionHref: null,
      secondaryActionLabel: "Edit profile",
      secondaryActionHref: "/onboarding/profile",
      detail: "Nigeria · +234 80••••••78",
    });
    expect(identity).toMatchObject({
      complete: false,
      state: "action_required",
      statusLabel: "Not started",
      promptTitle: "Verify your identity",
      actionLabel: "Verify identity",
      actionHref: "/onboarding/identity",
    });
    expect(identity.promptDescription).toContain("Choose BVN or NIN");
    expect(view.overallStatus).toBe("in_progress");
  });

  it("uses regional identity copy outside Nigeria", () => {
    for (const [countryCode, countryName] of [
      ["GH", "Ghana"],
      ["KE", "Kenya"],
      ["GB", "United Kingdom"],
      ["US", "United States"],
    ] as const) {
      const view = computeOnboarding(
        makeInput({
          profile: withProfile({
            countryCode,
            countryName,
            phoneE164: null,
          }),
        }),
      );
      expect(view.complete).toBe(false);
      expect(view.masked.phone).toBeNull();
      expect(view.steps[1].state).toBe("action_required");
    }

    const ghana = computeOnboarding(
      makeInput({
        profile: withProfile({
          countryCode: "GH",
          countryName: "Ghana",
          phoneE164: "+233241234567",
        }),
      }),
    );
    expect(ghana.masked.phone).toBe("+233 24•••••67");
    expect(ghana.steps[2].promptDescription).toContain(
      "identity check configured for your country",
    );
    expect(ghana.steps[2].promptDescription).not.toContain("BVN or NIN");
  });

  it.each<{
    status: KycStatus;
    state: string;
    label: string;
    prompt: string;
    action: string;
    overall: string;
  }>([
    {
      status: "in_progress",
      state: "in_progress",
      label: "In progress",
      prompt: "Continue identity verification",
      action: "Continue verification",
      overall: "in_progress",
    },
    {
      status: "pending_review",
      state: "pending_review",
      label: "Pending review",
      prompt: "Identity check pending review",
      action: "View verification status",
      overall: "pending_review",
    },
    {
      status: "action_required",
      state: "action_required",
      label: "Action required",
      prompt: "More information needed",
      action: "Continue verification",
      overall: "action_required",
    },
    {
      status: "rejected",
      state: "rejected",
      label: "Rejected",
      prompt: "Identity verification wasn't approved",
      action: "Review next steps",
      overall: "rejected",
    },
    {
      status: "reverification_required",
      state: "reverification_required",
      label: "Re-verification required",
      prompt: "Verify your identity again",
      action: "Start re-verification",
      overall: "reverification_required",
    },
  ])(
    "maps KYC status $status to state, prompt and overall status",
    ({ status, state, label, prompt, action, overall }) => {
      const view = computeOnboarding(
        makeInput({
          profile: withProfile({ kycStatus: status }),
          latestKyc: {
            idType: "bvn",
            idLast4: "8901",
            status,
            livenessStatus: "pending",
          },
        }),
      );

      expect(view.complete).toBe(false);
      expect(view.prompts).toEqual(["identity"]);
      expect(view.currentStep).toBe("identity");
      expect(view.overallStatus).toBe(overall);
      expect(view.overallLabel).toBe(label);
      expect(view.kyc.status).toBe(status);
      expect(view.kyc.statusLabel).toBe(label);
      expect(view.kyc.livenessStatus).toBe("pending");
      expect(view.kyc.livenessLabel).toBe("Pending");
      expect(view.kyc.idType).toBe("bvn");
      expect(view.kyc.maskedIdentifier).toBe("BVN •••• 8901");
      expect(view.masked.identity).toBe("BVN •••• 8901");

      const identity = view.steps[2];
      expect(identity).toMatchObject({
        complete: false,
        state,
        statusLabel: label,
        promptTitle: prompt,
        actionLabel: action,
        actionHref: "/onboarding/identity",
        detail: "BVN •••• 8901",
      });
    },
  );

  it("reports no prompts for a fully verified user", () => {
    const view = computeOnboarding(
      makeInput({
        profile: withProfile({ kycStatus: "approved" }),
        latestKyc: {
          idType: "bvn",
          idLast4: "12345678901",
          status: "approved",
          livenessStatus: "passed",
        },
      }),
    );

    expect(view.complete).toBe(true);
    expect(view.completedCount).toBe(3);
    expect(view.totalCount).toBe(3);
    expect(view.prompts).toEqual([]);
    expect(view.currentStep).toBeNull();
    expect(view.overallStatus).toBe("approved");
    expect(view.overallLabel).toBe("Approved");
    expect(view.steps.every((step) => step.complete)).toBe(true);
    expect(view.steps.every((step) => step.state === "completed")).toBe(true);
    expect(view.steps.every((step) => step.promptTitle === null)).toBe(true);
    expect(view.steps.every((step) => step.actionHref === null)).toBe(true);
    expect(view.steps[2]).toMatchObject({
      title: "Identity verification",
      description: "Your identity is verified. Financial features are unlocked.",
      statusLabel: "Approved",
      detail: "BVN •••• 8901",
    });
    expect(view.kyc).toEqual({
      status: "approved",
      statusLabel: "Approved",
      livenessStatus: "passed",
      livenessLabel: "Passed",
      idType: "bvn",
      maskedIdentifier: "BVN •••• 8901",
    });
  });

  it("keeps an approved KYC from completing onboarding while profile or email is missing", () => {
    const noProfile = computeOnboarding(
      makeInput({
        profile: withProfile({
          countryCode: null,
          countryName: null,
          phoneE164: null,
          kycStatus: "approved",
        }),
      }),
    );
    expect(noProfile.complete).toBe(false);
    expect(noProfile.completedCount).toBe(1);
    expect(noProfile.prompts).toEqual(["profile", "identity"]);
    expect(noProfile.currentStep).toBe("profile");
    expect(noProfile.steps[2]).toMatchObject({
      complete: false,
      state: "locked",
      promptTitle: null,
      actionHref: null,
    });
    expect(noProfile.overallStatus).toBe("in_progress");

    const unverified = computeOnboarding(
      makeInput({
        emailVerified: false,
        profile: withProfile({ kycStatus: "approved" }),
        latestKyc: {
          idType: "nin",
          idLast4: "4321",
          status: "approved",
          livenessStatus: "passed",
        },
      }),
    );
    expect(unverified.complete).toBe(false);
    expect(unverified.currentStep).toBe("email");
    expect(unverified.prompts).toEqual(["email", "identity"]);
    expect(unverified.steps[0].state).toBe("action_required");
    expect(unverified.steps[1].complete).toBe(true);
    expect(unverified.steps[2]).toMatchObject({
      complete: false,
      state: "locked",
      promptTitle: null,
    });
    expect(unverified.overallStatus).toBe("in_progress");
  });

  it("locks profile and identity until the email is verified", () => {
    const view = computeOnboarding(
      makeInput({
        emailVerified: false,
        profile: {
          countryCode: null,
          countryName: null,
          phoneE164: null,
          kycStatus: "not_started",
        },
      }),
    );

    expect(view.complete).toBe(false);
    expect(view.completedCount).toBe(0);
    expect(view.currentStep).toBe("email");
    expect(view.prompts).toEqual(["email", "profile", "identity"]);
    expect(view.overallStatus).toBe("not_started");
    expect(view.overallLabel).toBe("Not started");
    expect(view.steps[0]).toMatchObject({
      complete: false,
      state: "action_required",
      statusLabel: "Not verified",
      promptTitle: "Verify your email address",
      actionLabel: "Verify email",
      actionHref: "/verify-email",
    });
    expect(view.steps[1]).toMatchObject({
      complete: false,
      state: "locked",
      statusLabel: "Locked",
      promptTitle: null,
      actionHref: null,
    });
    expect(view.steps[2]).toMatchObject({
      complete: false,
      state: "locked",
      statusLabel: "Locked",
      promptTitle: null,
      actionHref: null,
    });
  });

  it("treats a partial profile (country without phone or vice versa) as incomplete", () => {
    const countryOnly = computeOnboarding(
      makeInput({
        profile: withProfile({ phoneE164: null }),
      }),
    );
    expect(countryOnly.complete).toBe(false);
    expect(countryOnly.currentStep).toBe("profile");
    expect(countryOnly.steps[1].complete).toBe(false);
    expect(countryOnly.masked.phone).toBeNull();

    const phoneOnly = computeOnboarding(
      makeInput({
        profile: withProfile({
          countryCode: null,
          countryName: null,
          phoneE164: "+2348012345678",
        }),
      }),
    );
    expect(phoneOnly.complete).toBe(false);
    expect(phoneOnly.currentStep).toBe("profile");
    expect(phoneOnly.steps[1].complete).toBe(false);
    expect(phoneOnly.steps[1].state).toBe("action_required");
    expect(phoneOnly.masked.phone).toBe("+234 80••••••78");

    const unsupported = computeOnboarding(
      makeInput({
        profile: withProfile({ countryCode: "XX", countryName: null }),
      }),
    );
    expect(unsupported.complete).toBe(false);
    expect(unsupported.currentStep).toBe("profile");
    expect(unsupported.steps[1].complete).toBe(false);
  });

  it("masks every sensitive value in the returned view and is deterministic", () => {
    const input = makeInput({
      profile: withProfile({
        countryCode: "NG",
        countryName: "Nigeria",
        phoneE164: "+2348012345678",
        kycStatus: "approved",
      }),
      latestKyc: {
        idType: "bvn",
        idLast4: "8901",
        status: "approved",
        livenessStatus: "passed",
      },
    });

    const view = computeOnboarding(input);
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain(verifiedEmail);
    expect(serialized).not.toContain("ada.lovelace");
    expect(serialized).not.toContain("8012345678");
    expect(serialized).not.toContain("+2348012345678");
    expect(serialized).toContain("•");
    expect(serialized).toContain("+234 80••••••78");
    expect(serialized).toContain("BVN •••• 8901");
    expect(computeOnboarding(input)).toEqual(view);
  });
});
