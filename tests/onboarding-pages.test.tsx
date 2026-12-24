// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  computeOnboarding,
  type OnboardingInput,
} from "@/lib/onboarding/steps";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getOnboardingStatus: vi.fn(),
  getSalaryAccountForUser: vi.fn(),
  getDashboardMetrics: vi.fn(),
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

vi.mock("@/lib/onboarding/service", () => ({
  getOnboardingStatus: mocks.getOnboardingStatus,
}));

vi.mock("@/lib/salary-accounts/service", () => ({
  getSalaryAccountForUser: mocks.getSalaryAccountForUser,
}));

vi.mock("@/lib/dashboard/service", () => ({
  getDashboardMetrics: mocks.getDashboardMetrics,
}));

import DashboardPage, { DashboardContent } from "@/app/dashboard/page";
import DashboardError from "@/app/dashboard/error";
import DashboardLoading from "@/app/dashboard/loading";

const session = {
  user: { id: "u1", firstName: "Ada", name: "Ada Lovelace" },
};

function onboarding(overrides: Partial<OnboardingInput> = {}) {
  return computeOnboarding({
    email: "ada.lovelace@example.com",
    emailVerified: true,
    profile: {
      countryCode: null,
      countryName: null,
      phoneE164: null,
      kycStatus: "not_started",
    },
    latestKyc: null,
    ...overrides,
  });
}

function savedProfile(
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

function emptyMetrics() {
  return {
    summary: {
      currency: "NGN",
      periodLabel: "December 2026",
      periodStart: "2026-11-30T23:00:00.000Z",
      periodEnd: "2026-12-31T23:00:00.000Z",
      salaryReceivedThisPeriodMinor: 0,
      totalConfirmedSalaryMinor: 0,
      hasConfirmedSalary: false,
      totalSuccessfullyAllocatedMinor: 0,
      totalWalletBalanceMinor: 0,
      walletCount: 0,
      salaryRemainingMinor: 0,
      salaryPendingHoldMinor: 0,
    },
    expectedDates: {
      expectedSalaryDay: null,
      nextExpectedSalaryDate: null,
      nextExpectedSplitDate: null,
    },
    splitActivity: [],
    wallets: [],
    recentTransactions: [],
    runNow: {
      eligible: false,
      blockers: ["KYC_NOT_APPROVED"],
      currency: "NGN",
      availableBalanceMinor: 0,
      totalRequestedMinor: 0,
      totalAllocatedMinor: 0,
      remainderMinor: 0,
      allocationCount: 0,
      message: "Verify your identity to unlock Run Now.",
    },
    prompts: [
      {
        key: "expected_payday",
        title: "Set your expected payday",
        description:
          "Add the day you usually receive salary so PaySplit can show your next expected salary and split date.",
        actionLabel: "Set payday in settings",
        actionHref: "/settings",
        tone: "info",
      },
    ],
    generatedAt: "2026-12-22T10:00:00.000Z",
  };
}

async function renderDashboard(salaryAccount: unknown = null) {
  mocks.getSession.mockResolvedValue(session);
  mocks.getSalaryAccountForUser.mockResolvedValue(salaryAccount);
  mocks.getDashboardMetrics.mockResolvedValue(emptyMetrics());
  render(await DashboardContent());
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.getOnboardingStatus.mockReset();
  mocks.getSalaryAccountForUser.mockReset();
  mocks.getSalaryAccountForUser.mockResolvedValue(null);
  mocks.getDashboardMetrics.mockReset();
  mocks.getDashboardMetrics.mockResolvedValue(emptyMetrics());
  mocks.redirect.mockClear();
});

afterEach(() => {
  cleanup();
});

describe("dashboard onboarding gate", () => {
  it("shows the loading boundary while dashboard data streams in", () => {
    mocks.getSession.mockReturnValue(new Promise(() => {}));
    render(<DashboardPage />);
    expect(screen.getByText("Loading your dashboard…")).toBeTruthy();
  });

  it("redirects signed-out visitors to sign in", async () => {
    mocks.getSession.mockResolvedValue(null);
    await expect(DashboardContent()).rejects.toThrow("NEXT_REDIRECT:/sign-in");
    expect(mocks.redirect).toHaveBeenCalledWith("/sign-in");
    expect(mocks.getOnboardingStatus).not.toHaveBeenCalled();
  });

  it("prompts profile setup for a user with only email verified and masks details", async () => {
    mocks.getOnboardingStatus.mockResolvedValue(onboarding());
    await renderDashboard();

    expect(screen.getByText("Welcome, Ada.")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Finish setting up your profile" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Set up profile" }).getAttribute("href"),
    ).toBe("/onboarding/profile");
    expect(screen.getByText("1 of 3 complete")).toBeTruthy();

    const current = screen
      .getAllByRole("listitem")
      .find((item) => item.getAttribute("aria-current") === "step");
    expect(current?.textContent).toContain("Profile setup");

    expect(screen.getByText("Verified")).toBeTruthy();
    expect(screen.getAllByText("Not started").length).toBeGreaterThan(0);
    expect(screen.getByText("Locked")).toBeTruthy();
    expect(screen.getByText("Not added")).toBeTruthy();
    expect(
      screen.getAllByText(`ad${"•".repeat(10)}@example.com`).length,
    ).toBeGreaterThan(0);

    const text = document.body.textContent ?? "";
    expect(text).not.toContain("ada.lovelace@example.com");
    expect(text).not.toContain("ada.lovelace");
    expect(screen.queryByRole("link", { name: "Set up identity" })).toBeNull();
  });

  it("resumes at identity verification without repeating completed steps", async () => {
    mocks.getOnboardingStatus.mockResolvedValue(
      onboarding({ profile: savedProfile() }),
    );
    await renderDashboard();

    expect(
      screen.getByRole("heading", { name: "Verify your identity" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Verify identity" }).getAttribute("href"),
    ).toBe("/onboarding/identity");
    expect(screen.getByText("2 of 3 complete")).toBeTruthy();
    expect(screen.getByText("Complete")).toBeTruthy();

    // Completed profile stays editable, but onboarding does not send the user
    // back through profile setup or email verification.
    expect(
      screen.getByRole("link", { name: "Edit profile" }).getAttribute("href"),
    ).toBe("/onboarding/profile");
    expect(screen.queryByText("Finish setting up your profile")).toBeNull();
    expect(screen.queryByRole("link", { name: "Verify email" })).toBeNull();

    const current = screen
      .getAllByRole("listitem")
      .find((item) => item.getAttribute("aria-current") === "step");
    expect(current?.textContent).toContain("Identity verification");

    expect(
      screen.getAllByText("+234 80••••••78").length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("Not submitted")).toBeTruthy();

    const text = document.body.textContent ?? "";
    expect(text).not.toContain("+2348012345678");
    expect(text).not.toContain("08012345678");
    expect(text).not.toContain("0801 234 5678");
    expect(text).not.toContain("ada.lovelace");
  });

  it("shows status-specific prompts for pending review and rejected KYC", async () => {
    mocks.getOnboardingStatus.mockResolvedValue(
      onboarding({
        profile: savedProfile({ kycStatus: "pending_review" }),
        latestKyc: {
          idType: "bvn",
          idLast4: "8901",
          status: "pending_review",
          livenessStatus: "pending",
        },
      }),
    );
    await renderDashboard();

    expect(
      screen.getByRole("heading", { name: "Identity check pending review" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "View verification status" })
        .getAttribute("href"),
    ).toBe("/onboarding/identity");
    expect(screen.getAllByText("BVN •••• 8901").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Pending review").length).toBeGreaterThan(0);
    expect(screen.getByText("Pending")).toBeTruthy();

    cleanup();
    mocks.getOnboardingStatus.mockResolvedValue(
      onboarding({
        profile: savedProfile({ kycStatus: "rejected" }),
        latestKyc: {
          idType: "nin",
          idLast4: "4321",
          status: "rejected",
          livenessStatus: "failed",
        },
      }),
    );
    render(await DashboardContent());

    expect(
      screen.getByRole("heading", {
        name: "Identity verification wasn't approved",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Review next steps" }).getAttribute("href"),
    ).toBe("/onboarding/identity");
    expect(screen.getAllByText("Rejected").length).toBeGreaterThan(0);
    expect(screen.getAllByText("NIN •••• 4321").length).toBeGreaterThan(0);
  });

  it("shows no onboarding prompts for a fully verified user", async () => {
    mocks.getOnboardingStatus.mockResolvedValue(
      onboarding({
        profile: savedProfile({ kycStatus: "approved" }),
        latestKyc: {
          idType: "bvn",
          idLast4: "8901",
          status: "approved",
          livenessStatus: "passed",
        },
      }),
    );
    const now = new Date().toISOString();
    await renderDashboard({
      id: "sa-1",
      status: "active",
      statusLabel: "Ready",
      currency: "NGN",
      bankCode: "50515",
      bankName: "Moniepoint Microfinance Bank",
      accountNumber: "6254727989",
      accountName: "Ada Lovelace",
      failureReason: null,
      failureMessage: null,
      canRetry: false,
      provisionedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    expect(screen.getByText("Onboarding complete")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Everything is set up" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Your salary account" }),
    ).toBeTruthy();
    expect(screen.getByText("6254727989")).toBeTruthy();
    expect(screen.getByText("3 of 3 complete")).toBeTruthy();
    expect(screen.getAllByText("Approved").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Passed").length).toBeGreaterThan(0);
    expect(
      screen.getAllByText("BVN •••• 8901").length,
    ).toBeGreaterThan(0);

    expect(screen.queryByText("Finish setting up your profile")).toBeNull();
    expect(screen.queryByText("Verify identity")).toBeNull();
    expect(screen.queryByText("Complete verification")).toBeNull();
    expect(
      document.querySelectorAll('[aria-current="step"]'),
    ).toHaveLength(0);

    const links = screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    expect(links).not.toContain("/onboarding/identity");
    expect(links).not.toContain("/verify-email");
    expect(links).toContain("/onboarding/profile");

    const text = document.body.textContent ?? "";
    expect(text).not.toContain("ada.lovelace@example.com");
    expect(text).not.toContain("+2348012345678");
    expect(text).not.toContain("08012345678");
  });
});

describe("dashboard loading and error states", () => {
  it("renders a loading state with skeleton placeholders", () => {
    render(<DashboardLoading />);
    expect(screen.getByText("Loading your dashboard…")).toBeTruthy();
    expect(
      document.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThanOrEqual(5);
    expect(screen.getByRole("main").getAttribute("aria-busy")).toBe("true");
  });

  it("renders an error state that can retry or sign in again", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const reset = vi.fn();
    const user = userEvent.setup();
    render(
      <DashboardError error={new Error("boom")} reset={reset} />,
    );

    expect(
      screen.getByRole("heading", { name: "Dashboard unavailable" }),
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "We couldn't load your dashboard.",
    );
    expect(
      screen.getByRole("link", { name: "Sign in again" }).getAttribute("href"),
    ).toBe("/sign-in");

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
