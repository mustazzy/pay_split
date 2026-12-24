// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getKycFlowConfig } from "@/lib/kyc/config";
import type { KycOverview } from "@/lib/kyc/view-types";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getKycOverview: vi.fn(),
  getProfile: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));

vi.mock("@/lib/kyc/service", () => ({
  getKycOverview: mocks.getKycOverview,
}));

vi.mock("@/lib/profile/service", () => ({
  getProfile: mocks.getProfile,
}));

import IdentityVerificationPage, {
  IdentityVerificationContent,
} from "@/app/(onboarding)/onboarding/identity/page";
import IdentityVerificationLoading from "@/app/(onboarding)/onboarding/identity/loading";
import IdentityVerificationError from "@/app/(onboarding)/onboarding/identity/error";

function profile(overrides: Record<string, unknown> = {}) {
  return {
    countryCode: "NG",
    countryName: "Nigeria",
    phone: "08012345678",
    phoneE164: "+2348012345678",
    expectedSalaryDay: null,
    nextExpectedSalaryDate: null,
    kycStatus: "not_started",
    notifySalaryReceived: true,
    notifySplitSummary: true,
    notifyReceipts: true,
    complete: true,
    ...overrides,
  };
}

function overview(overrides: Partial<KycOverview> = {}): KycOverview {
  const flow = getKycFlowConfig("NG");
  if (!flow) throw new Error("Expected Nigeria KYC flow");
  const now = new Date().toISOString();
  return {
    status: "in_progress",
    statusLabel: "In progress",
    livenessStatus: "not_started",
    livenessLabel: "Not started",
    idType: "bvn",
    maskedIdentifier: "BVN •••• 2222",
    actionMessage: null,
    nextStep: "Enter the verification code we sent to your phone.",
    canStart: true,
    flow,
    verification: {
      id: "v1",
      idType: "bvn",
      maskedIdentifier: "BVN •••• 2222",
      status: "in_progress",
      statusLabel: "In progress",
      livenessStatus: "not_started",
      livenessLabel: "Not started",
      stage: "awaiting_code",
      attemptNo: 1,
      canResume: true,
      requiresCode: true,
      requiresLiveness: true,
      codeVerified: false,
      actionMessage: null,
      nextStep: "Enter the verification code we sent to your phone.",
      createdAt: now,
      submittedAt: now,
      approvedAt: null,
    },
    ...overrides,
  };
}

const session = {
  user: {
    id: "u1",
    firstName: "Ada",
    name: "Ada Lovelace",
    emailVerified: true,
  },
};

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.getKycOverview.mockReset();
  mocks.getProfile.mockReset();
  mocks.redirect.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("identity verification page", () => {
  it("shows the loading boundary while session data streams in", () => {
    mocks.getSession.mockReturnValue(new Promise(() => {}));
    render(<IdentityVerificationPage />);
    expect(screen.getByText("Loading identity verification…")).toBeTruthy();
  });

  it("redirects signed-out visitors to sign in and back to onboarding", async () => {
    mocks.getSession.mockResolvedValue(null);
    await expect(IdentityVerificationContent()).rejects.toThrow(
      "NEXT_REDIRECT:/sign-in?next=/onboarding/identity",
    );
    expect(mocks.redirect).toHaveBeenCalledWith(
      "/sign-in?next=/onboarding/identity",
    );
    expect(mocks.getKycOverview).not.toHaveBeenCalled();
    expect(mocks.getProfile).not.toHaveBeenCalled();
  });

  it("renders the KYC flow with masked phone details only", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getKycOverview.mockResolvedValue(overview());
    mocks.getProfile.mockResolvedValue(profile());

    render(await IdentityVerificationContent());

    expect(
      screen.getByRole("heading", { name: "Enter your verification code" }),
    ).toBeTruthy();
    expect(
      screen.getAllByText("We sent a verification code to +234 80••••••78.").length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("BVN •••• 2222").length).toBeGreaterThan(0);
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("+2348012345678");
    expect(text).not.toContain("08012345678");
    expect(text).not.toContain("22222222222");
  });

  it("shows the prerequisite gate when the session email is not verified", async () => {
    mocks.getSession.mockResolvedValue({
      user: { ...session.user, emailVerified: false },
    });
    mocks.getKycOverview.mockResolvedValue(overview());
    mocks.getProfile.mockResolvedValue(profile());

    render(await IdentityVerificationContent());

    expect(
      screen.getByRole("heading", { name: "Verify your email first" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Verify email/ }).getAttribute("href"),
    ).toBe("/verify-email");
  });
});

describe("identity verification loading and error states", () => {
  it("renders a loading skeleton", () => {
    render(<IdentityVerificationLoading />);
    expect(screen.getByText("Loading identity verification…")).toBeTruthy();
    expect(
      document.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThanOrEqual(5);
    expect(
      screen.getByText("Loading identity verification…").closest("[aria-busy]")
        ?.getAttribute("aria-busy"),
    ).toBe("true");
  });

  it("renders an error state that can retry or return to the dashboard", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const reset = vi.fn();
    const user = userEvent.setup();
    render(<IdentityVerificationError error={new Error("boom")} reset={reset} />);

    expect(
      screen.getByRole("heading", { name: "Verification unavailable" }),
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "We couldn't load your identity verification.",
    );
    expect(
      screen
        .getByRole("link", { name: "Back to dashboard" })
        .getAttribute("href"),
    ).toBe("/dashboard");

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
