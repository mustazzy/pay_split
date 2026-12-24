// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import {
  computeOnboarding,
  type OnboardingInput,
} from "@/lib/onboarding/steps";
import type { DashboardMetricsView } from "@/lib/dashboard/view-types";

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

import { DashboardContent } from "@/app/dashboard/page";

const session = {
  user: { id: "u1", firstName: "Ada", name: "Ada Lovelace" },
};

function onboarding(kycStatus: "not_started" | "approved" = "approved") {
  const input: OnboardingInput = {
    email: "ada.lovelace@example.com",
    emailVerified: true,
    profile: {
      countryCode: "NG",
      countryName: "Nigeria",
      phoneE164: "+2348012345678",
      kycStatus,
    },
    latestKyc:
      kycStatus === "approved"
        ? {
            idType: "bvn",
            idLast4: "8901",
            status: "approved",
            livenessStatus: "passed",
          }
        : null,
  };
  return computeOnboarding(input);
}

function activeSalaryAccount() {
  const now = "2026-12-01T09:00:00.000Z";
  return {
    id: "sa-1",
    status: "active" as const,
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

function fullMetrics(
  overrides: Partial<DashboardMetricsView> = {},
): DashboardMetricsView {
  return {
    summary: {
      currency: "NGN",
      periodLabel: "December 2026",
      periodStart: "2026-11-30T23:00:00.000Z",
      periodEnd: "2026-12-31T23:00:00.000Z",
      salaryReceivedThisPeriodMinor: 5_000_000,
      totalConfirmedSalaryMinor: 8_000_000,
      hasConfirmedSalary: true,
      totalSuccessfullyAllocatedMinor: 3_200_000,
      totalWalletBalanceMinor: 1_000_000,
      walletCount: 2,
      salaryRemainingMinor: 4_100_000,
      salaryPendingHoldMinor: 700_000,
    },
    expectedDates: {
      expectedSalaryDay: 25,
      nextExpectedSalaryDate: "2026-12-25",
      nextExpectedSplitDate: "2026-12-25",
    },
    splitActivity: [
      {
        id: "exec-1",
        reference: "split:manual:exec-1",
        trigger: "manual",
        triggerLabel: "Run now",
        status: "partially_completed",
        statusLabel: "Partially completed",
        currency: "NGN",
        sourceAmountMinor: 1_000_000,
        allocatedWalletMinor: 600_000,
        allocatedBeneficiaryMinor: 0,
        totalAllocatedMinor: 600_000,
        skippedMinor: 400_000,
        pendingMinor: 100_000,
        remainderMinor: 300_000,
        failureReason: "transfer_failed",
        createdAt: "2026-12-06T09:05:00.000Z",
        completedAt: "2026-12-06T09:06:00.000Z",
      },
    ],
    wallets: [
      {
        id: "w1",
        name: "Rent savings",
        category: "rent",
        categoryLabel: "Rent",
        currency: "NGN",
        availableBalanceMinor: 1_000_000,
        postedBalanceMinor: 1_200_000,
        pendingHoldMinor: 200_000,
        targetAmountMinor: 2_000_000,
        targetPercentComplete: 60,
        linkedRuleName: "Rent rule",
      },
      {
        id: "w2",
        name: "Emergency",
        category: "emergency",
        categoryLabel: "Emergency",
        currency: "NGN",
        availableBalanceMinor: 0,
        postedBalanceMinor: 0,
        pendingHoldMinor: 0,
        targetAmountMinor: null,
        targetPercentComplete: null,
        linkedRuleName: null,
      },
    ],
    recentTransactions: [
      {
        id: "t1",
        reference: "ltx:t1",
        type: "salary_received",
        typeLabel: "Salary received",
        kind: "income",
        status: "succeeded",
        statusLabel: "Completed",
        amountMinor: 5_000_000,
        currency: "NGN",
        description: "Salary received",
        statusReason: null,
        createdAt: "2026-12-05T09:00:00.000Z",
        completedAt: "2026-12-05T09:00:00.000Z",
      },
      {
        id: "t2",
        reference: "ltx:t2",
        type: "wallet_allocation",
        typeLabel: "Wallet allocation",
        kind: "internal",
        status: "succeeded",
        statusLabel: "Completed",
        amountMinor: 1_200_000,
        currency: "NGN",
        description: "Split allocation to Rent savings",
        statusReason: null,
        createdAt: "2026-12-06T09:00:00.000Z",
        completedAt: "2026-12-06T09:00:00.000Z",
      },
      {
        id: "t3",
        reference: "ltx:t3",
        type: "beneficiary_transfer",
        typeLabel: "Beneficiary transfer",
        kind: "external",
        status: "pending",
        statusLabel: "Pending",
        amountMinor: 700_000,
        currency: "NGN",
        description: "Transfer to landlord",
        statusReason: null,
        createdAt: "2026-12-07T09:00:00.000Z",
        completedAt: null,
      },
      {
        id: "t4",
        reference: "ltx:t4",
        type: "beneficiary_transfer",
        typeLabel: "Beneficiary transfer",
        kind: "external",
        status: "failed",
        statusLabel: "Failed",
        amountMinor: 300_000,
        currency: "NGN",
        description: "Transfer to school",
        statusReason: "provider_failed",
        createdAt: "2026-12-08T09:00:00.000Z",
        completedAt: null,
      },
    ],
    runNow: {
      eligible: true,
      blockers: [],
      currency: "NGN",
      availableBalanceMinor: 4_100_000,
      totalRequestedMinor: 1_000_000,
      totalAllocatedMinor: 1_000_000,
      remainderMinor: 3_100_000,
      allocationCount: 1,
      message: null,
    },
    prompts: [],
    generatedAt: "2026-12-22T10:00:00.000Z",
    ...overrides,
  };
}

async function renderDashboard(
  metrics: DashboardMetricsView = fullMetrics(),
  kycStatus: "not_started" | "approved" = "approved",
) {
  mocks.getSession.mockResolvedValue(session);
  mocks.getOnboardingStatus.mockResolvedValue(onboarding(kycStatus));
  mocks.getSalaryAccountForUser.mockResolvedValue(
    kycStatus === "approved" ? activeSalaryAccount() : null,
  );
  mocks.getDashboardMetrics.mockResolvedValue(metrics);
  render(await DashboardContent());
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.getOnboardingStatus.mockReset();
  mocks.getSalaryAccountForUser.mockReset();
  mocks.getDashboardMetrics.mockReset();
  mocks.redirect.mockClear();
});

afterEach(() => {
  cleanup();
});

describe("dashboard page", () => {
  it("renders summary cards, salary account, expected dates, activity, wallets and transactions from metrics", async () => {
    await renderDashboard();

    const summaryRegion = screen.getByRole("region", {
      name: "Financial summary",
    });
    expect(
      within(summaryRegion).getByRole("heading", { name: "Salary received" }),
    ).toBeTruthy();
    expect(within(summaryRegion).getByText("This month")).toBeTruthy();
    expect(within(summaryRegion).getByText("December 2026")).toBeTruthy();
    expect(within(summaryRegion).getByText("₦50,000.00")).toBeTruthy();
    expect(
      within(summaryRegion).getByText("Successfully allocated"),
    ).toBeTruthy();
    expect(within(summaryRegion).getByText("₦32,000.00")).toBeTruthy();
    expect(within(summaryRegion).getByText("Total wallet balance")).toBeTruthy();
    expect(within(summaryRegion).getByText("₦10,000.00")).toBeTruthy();
    expect(within(summaryRegion).getByText("Salary remaining")).toBeTruthy();
    expect(within(summaryRegion).getByText("₦41,000.00")).toBeTruthy();
    expect(
      within(summaryRegion).getByText(
        "₦7,000.00 on hold for pending transfers.",
      ),
    ).toBeTruthy();

    expect(
      screen.getByRole("heading", { name: "Your salary account" }),
    ).toBeTruthy();
    expect(screen.getByText("Moniepoint Microfinance Bank")).toBeTruthy();
    expect(screen.getByText("6254727989")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy details" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Share details" })).toBeTruthy();

    expect(
      screen.getByRole("heading", { name: "Expected dates" }),
    ).toBeTruthy();
    expect(screen.getAllByText("25 Dec 2026")).toHaveLength(2);
    expect(screen.getAllByText("Expected").length).toBeGreaterThanOrEqual(2);

    expect(
      screen.getByRole("heading", { name: "Recent split activity" }),
    ).toBeTruthy();
    expect(screen.getByText("Run now split")).toBeTruthy();
    expect(screen.getByText("Partially completed")).toBeTruthy();
    expect(screen.getByText("₦6,000.00")).toBeTruthy();

    expect(screen.getByRole("heading", { name: "Wallets" })).toBeTruthy();
    expect(screen.getByText("Rent savings")).toBeTruthy();
    expect(screen.getAllByText("Emergency").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("60%")).toBeTruthy();

    expect(
      screen.getByRole("heading", { name: "Recent transactions" }),
    ).toBeTruthy();
    expect(screen.getAllByText("Beneficiary transfer").length).toBe(2);
    expect(screen.getByText("Internal")).toBeTruthy();
    expect(screen.getAllByText("External").length).toBe(2);
    expect(screen.getAllByText("Pending").length).toBeGreaterThan(0);
    expect(screen.getByText("Failed")).toBeTruthy();
    expect(screen.getByText("+₦50,000.00")).toBeTruthy();
    expect(screen.queryByText("+₦7,000.00")).toBeNull();
    expect(screen.queryByText("+₦3,000.00")).toBeNull();

    expect(screen.getByRole("heading", { name: "Run Now" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Review Run Now" }),
    ).toBeTruthy();
    expect(screen.getByText("Available to split")).toBeTruthy();
    expect(screen.getByText("Stays in salary account")).toBeTruthy();

    expect(
      screen
        .getByRole("link", { name: "View wallets" })
        .getAttribute("href"),
    ).toBe("/wallets");
    expect(
      screen
        .getByRole("link", { name: "View split history" })
        .getAttribute("href"),
    ).toBe("/split/history");
    expect(
      screen
        .getByRole("link", { name: /View breakdown for Run now split/ })
        .getAttribute("href"),
    ).toBe("/split/history/exec-1");
    expect(
      screen
        .getByRole("link", { name: "View transactions" })
        .getAttribute("href"),
    ).toBe("/transactions");
  });

  it("renders empty and locked states for a user without verified identity", async () => {
    const metrics = fullMetrics({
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
        expectedSalaryDay: 25,
        nextExpectedSalaryDate: "2026-12-25",
        nextExpectedSplitDate: "2026-12-25",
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
          key: "wallet",
          title: "Create your first wallet",
          description:
            "Wallets give part of each confirmed salary a named place to go, like savings or rent.",
          actionLabel: "Create a wallet",
          actionHref: "/wallets",
          tone: "action",
        },
        {
          key: "split_rule",
          title: "Create and activate a split rule",
          description:
            "Split rules decide how each confirmed salary is shared between your wallets and beneficiaries.",
          actionLabel: "Set up a split rule",
          actionHref: "/split",
          tone: "action",
        },
      ],
    });

    await renderDashboard(metrics, "not_started");

    expect(
      screen.getByRole("heading", { name: "Verify your identity" }),
    ).toBeTruthy();
    expect(
      screen.getByText("Salary expected but not received"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Expected on 25 Dec 2026 (expected, not confirmed).",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Identity verification must be approved before you can run a split.",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Review Run Now" }),
    ).toBeNull();
    expect(screen.getByText("No split activity yet")).toBeTruthy();
    expect(screen.getByText("No wallets created")).toBeTruthy();
    expect(screen.getByText("No transactions available")).toBeTruthy();

    const promptsRegion = screen.getByRole("region", { name: "Next steps" });
    expect(
      within(promptsRegion).getByRole("heading", { name: "Create your first wallet" }),
    ).toBeTruthy();
    expect(
      within(promptsRegion)
        .getByRole("link", { name: "Create a wallet" })
        .getAttribute("href"),
    ).toBe("/wallets");
    expect(
      within(promptsRegion).getByRole("heading", {
        name: "Create and activate a split rule",
      }),
    ).toBeTruthy();
    expect(
      within(promptsRegion)
        .getByRole("link", { name: "Set up a split rule" })
        .getAttribute("href"),
    ).toBe("/split");

    expect(
      screen.queryByRole("link", { name: "Set expected payday" }),
    ).toBeNull();
  });

  it("shows not-set expected dates with a settings link when payday is missing", async () => {
    const metrics = fullMetrics({
      expectedDates: {
        expectedSalaryDay: null,
        nextExpectedSalaryDate: null,
        nextExpectedSplitDate: null,
      },
    });
    await renderDashboard(metrics);

    expect(screen.getAllByText("Not set")).toHaveLength(2);
    expect(
      screen
        .getByRole("link", { name: "Set expected payday" })
        .getAttribute("href"),
    ).toBe("/settings");
  });
});
