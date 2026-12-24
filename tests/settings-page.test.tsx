// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  computeOnboarding,
  type KycStatus,
  type LivenessStatus,
} from "@/lib/onboarding/steps";
import type { SalaryAccountView } from "@/lib/salary-accounts/view-types";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getProfile: vi.fn(),
  getOnboardingStatus: vi.fn(),
  getSalaryAccountForUser: vi.fn(),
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

vi.mock("@/lib/profile/service", () => ({
  getProfile: mocks.getProfile,
}));

vi.mock("@/lib/onboarding/service", () => ({
  getOnboardingStatus: mocks.getOnboardingStatus,
}));

vi.mock("@/lib/salary-accounts/service", () => ({
  getSalaryAccountForUser: mocks.getSalaryAccountForUser,
}));

import SettingsPage, { SettingsContent } from "@/app/settings/page";
import SettingsError from "@/app/settings/error";
import SettingsLoading from "@/app/settings/loading";

const session = {
  user: {
    id: "u1",
    firstName: "Ada",
    name: "Ada Lovelace",
    emailVerified: true,
  },
};

function profile(overrides: Record<string, unknown> = {}) {
  return {
    countryCode: "NG",
    countryName: "Nigeria",
    phone: "0801 234 5678",
    phoneE164: "+2348012345678",
    expectedSalaryDay: 25,
    nextExpectedSalaryDate: "2026-12-25",
    kycStatus: "approved",
    notifySalaryReceived: true,
    notifySplitSummary: true,
    notifyReceipts: false,
    complete: true,
    ...overrides,
  };
}

function onboarding({
  emailVerified = true,
  kycStatus = "approved" as KycStatus,
  livenessStatus = "passed" as LivenessStatus,
  profileComplete = true,
}: {
  emailVerified?: boolean;
  kycStatus?: KycStatus;
  livenessStatus?: LivenessStatus;
  profileComplete?: boolean;
} = {}) {
  const hasLatestKyc = kycStatus !== "not_started";
  return computeOnboarding({
    email: "ada.lovelace@example.com",
    emailVerified,
    profile: {
      countryCode: profileComplete ? "NG" : null,
      countryName: profileComplete ? "Nigeria" : null,
      phoneE164: profileComplete ? "+2348012345678" : null,
      kycStatus,
    },
    latestKyc: hasLatestKyc
      ? {
          idType: "bvn",
          idLast4: "2222",
          status: kycStatus,
          livenessStatus,
        }
      : null,
  });
}

function activeSalaryAccount(): SalaryAccountView {
  const now = "2026-12-01T09:00:00.000Z";
  return {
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
  };
}

async function renderSettings() {
  mocks.getSession.mockResolvedValue(session);
  mocks.getSalaryAccountForUser.mockResolvedValue(activeSalaryAccount());
  render(await SettingsContent());
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.getProfile.mockReset();
  mocks.getOnboardingStatus.mockReset();
  mocks.getSalaryAccountForUser.mockReset();
  mocks.getSalaryAccountForUser.mockResolvedValue(null);
  mocks.redirect.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("settings page", () => {
  it("shows the loading boundary while settings data streams in", () => {
    mocks.getSession.mockReturnValue(new Promise(() => {}));
    render(<SettingsPage />);
    expect(screen.getByText("Loading settings…")).toBeTruthy();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("renders the loading skeleton with its own assistive label", () => {
    render(<SettingsLoading />);
    expect(screen.getByText("Loading settings…")).toBeTruthy();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("redirects signed-out visitors to sign in and back to settings", async () => {
    mocks.getSession.mockResolvedValue(null);
    await expect(SettingsContent()).rejects.toThrow(
      "NEXT_REDIRECT:/sign-in?next=/settings",
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/sign-in?next=/settings");
    expect(mocks.getProfile).not.toHaveBeenCalled();
    expect(mocks.getOnboardingStatus).not.toHaveBeenCalled();
    expect(mocks.getSalaryAccountForUser).not.toHaveBeenCalled();
  });

  it("renders all settings sections with profile, verification, salary account and preferences", async () => {
    mocks.getProfile.mockResolvedValue(profile());
    mocks.getOnboardingStatus.mockResolvedValue(onboarding());
    await renderSettings();

    expect(
      screen.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Profile details" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Verification status" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Your salary account" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Expected salary date" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Email preferences" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Change password" }),
    ).toBeTruthy();

    // App shell navigation marks Settings as the current page.
    const settingsLinks = screen
      .getAllByRole("link", { name: "Settings" })
      .filter((link) => link.getAttribute("aria-current") === "page");
    expect(settingsLinks.length).toBeGreaterThan(0);
    expect(
      screen
        .getByRole("link", { name: "Skip to main content" })
        .getAttribute("href"),
    ).toBe("#main-content");

    // Profile fields are prefilled from the saved profile.
    expect(
      (screen.getByLabelText("Country") as HTMLSelectElement).value,
    ).toBe("NG");
    expect(
      (screen.getByLabelText("Phone number") as HTMLInputElement).value,
    ).toBe("0801 234 5678");

    // Verification details are masked.
    expect(screen.getAllByText("Approved").length).toBeGreaterThan(0);
    expect(
      screen.getAllByText("ad••••••••••@example.com").length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("+234 80••••••78").length).toBeGreaterThan(0);
    expect(screen.getAllByText("BVN •••• 2222").length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain("ada.lovelace@example.com");

    // Active salary account details are shown.
    expect(screen.getByText("Moniepoint Microfinance Bank")).toBeTruthy();
    expect(screen.getByText("6254727989")).toBeTruthy();

    // Payday and notification preferences come from the profile.
    expect(
      (screen.getByLabelText("Day of the month") as HTMLInputElement).value,
    ).toBe("25");
    expect(screen.getByText("25 Dec 2026")).toBeTruthy();

    const salaryReceived = screen.getByRole("checkbox", {
      name: "Salary received",
    }) as HTMLInputElement;
    const splitSummary = screen.getByRole("checkbox", {
      name: "Monthly split summary",
    }) as HTMLInputElement;
    const receipts = screen.getByRole("checkbox", {
      name: "Receipts",
    }) as HTMLInputElement;
    expect(salaryReceived.checked).toBe(true);
    expect(splitSummary.checked).toBe(true);
    expect(receipts.checked).toBe(false);

    // Section navigation points at real sections present on the page.
    const sectionNav = screen.getByRole("navigation", {
      name: "Settings sections",
    });
    for (const [label, id] of [
      ["Profile details", "profile"],
      ["Verification status", "verification"],
      ["Salary account", "salary-account"],
      ["Expected salary date", "payday"],
      ["Notifications", "notifications"],
      ["Security", "security"],
    ]) {
      const link = Array.from(
        sectionNav.querySelectorAll("a"),
      ).find((item) => item.textContent === label);
      expect(link?.getAttribute("href")).toBe(`#${id}`);
      expect(document.getElementById(id)).not.toBeNull();
    }
  });

  it("locks the salary account and links to the next verification step when KYC is not approved", async () => {
    mocks.getProfile.mockResolvedValue(
      profile({ kycStatus: "not_started" }),
    );
    mocks.getOnboardingStatus.mockResolvedValue(
      onboarding({
        kycStatus: "not_started",
        livenessStatus: "not_started",
      }),
    );
    await renderSettings();

    expect(
      screen.getByRole("heading", { name: "Salary account locked" }),
    ).toBeTruthy();
    expect(
      screen.getByText(/unlocks once identity verification is approved/),
    ).toBeTruthy();
    expect(screen.queryByText("Moniepoint Microfinance Bank")).toBeNull();
    expect(screen.queryByText("6254727989")).toBeNull();

    const verifyLinks = screen.getAllByRole("link", {
      name: "Verify identity",
    });
    expect(verifyLinks.length).toBeGreaterThan(0);
    for (const link of verifyLinks) {
      expect(link.getAttribute("href")).toBe("/onboarding/identity");
    }
    expect(screen.getAllByText("Not submitted").length).toBeGreaterThan(0);
    expect(
      screen.getByText("Verify your identity to unlock your salary account."),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Choose BVN or NIN and complete a quick liveness check/,
      ),
    ).toBeTruthy();
  });

  it("shows pending review copy and a status link without provisioning a salary account", async () => {
    mocks.getProfile.mockResolvedValue(
      profile({ kycStatus: "pending_review" }),
    );
    mocks.getOnboardingStatus.mockResolvedValue(
      onboarding({
        kycStatus: "pending_review",
        livenessStatus: "passed",
      }),
    );
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await renderSettings();

    expect(screen.getAllByText("Pending review").length).toBeGreaterThan(0);
    expect(screen.getAllByText("BVN •••• 2222").length).toBeGreaterThan(0);
    const statusLinks = screen.getAllByRole("link", {
      name: "View verification status",
    });
    expect(statusLinks.length).toBeGreaterThan(0);
    for (const link of statusLinks) {
      expect(link.getAttribute("href")).toBe("/onboarding/identity");
    }
    expect(
      screen.getByRole("heading", { name: "Salary account locked" }),
    ).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sends unverified email users to email verification from the next-step actions", async () => {
    mocks.getProfile.mockResolvedValue(profile({ kycStatus: "not_started" }));
    mocks.getOnboardingStatus.mockResolvedValue(
      onboarding({
        emailVerified: false,
        kycStatus: "not_started",
        livenessStatus: "not_started",
      }),
    );
    await renderSettings();

    const verifyLinks = screen.getAllByRole("link", {
      name: "Verify email",
    });
    expect(verifyLinks.length).toBeGreaterThan(0);
    for (const link of verifyLinks) {
      expect(link.getAttribute("href")).toBe("/verify-email");
    }
    expect(screen.getAllByText("Not verified").length).toBeGreaterThan(0);
  });

  it("renders an error state that can retry or return to the dashboard", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const reset = vi.fn();
    const user = userEvent.setup();
    render(<SettingsError error={new Error("boom")} reset={reset} />);

    expect(
      screen.getByRole("heading", { name: "Settings unavailable" }),
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "We couldn't load your settings.",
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
