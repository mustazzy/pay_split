// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { env } from "@/lib/env";
import { formatMinorUnits } from "@/lib/format/money";
import { WalletError } from "@/lib/wallets/errors";
import type {
  WalletDetailView as WalletDetail,
  WalletSummaryView,
} from "@/lib/wallets/view-types";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  listWallets: vi.fn(),
  getWalletDetail: vi.fn(),
  getOnboardingStatus: vi.fn(),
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

vi.mock("@/lib/wallets/service", () => ({
  listWallets: mocks.listWallets,
  getWalletDetail: mocks.getWalletDetail,
}));

vi.mock("@/lib/onboarding/service", () => ({
  getOnboardingStatus: mocks.getOnboardingStatus,
}));

import { WalletsContent } from "@/app/wallets/page";
import {
  WalletDetailContent,
  WalletDetailPanel,
} from "@/app/wallets/[id]/page";

const session = {
  user: { id: "u1", firstName: "Ada", name: "Ada Lovelace" },
};

const originalWalletToSalaryEnabled = env.WALLET_TO_SALARY_ENABLED;

function onboarding(kycStatus: "approved" | "pending_review" = "approved") {
  return {
    kyc: {
      status: kycStatus,
      statusLabel: kycStatus === "approved" ? "Approved" : "Pending review",
    },
  };
}

function summary(overrides: Partial<WalletSummaryView> = {}): WalletSummaryView {
  return {
    id: "w1",
    name: "Rent savings",
    category: "rent",
    targetAmountMinor: 200_000,
    description: "Save for next year's rent",
    currency: "NGN",
    balance: {
      currency: "NGN",
      postedBalanceMinor: 90_000,
      pendingHoldMinor: 10_000,
      availableBalanceMinor: 80_000,
    },
    targetProgress: {
      targetAmountMinor: 200_000,
      currentAmountMinor: 90_000,
      remainingAmountMinor: 110_000,
      percentComplete: 45,
    },
    linkedRule: {
      id: "r1",
      name: "Rent rule",
      method: "fixed",
      value: 50_000,
      priority: 1,
      status: "active",
      activatedAt: "2026-12-01T09:00:00.000Z",
      createdAt: "2026-12-01T09:00:00.000Z",
      updatedAt: "2026-12-01T09:00:00.000Z",
    },
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}

function detail(overrides: Partial<WalletDetail> = {}): WalletDetail {
  return {
    ...summary(),
    totalAllocatedMinor: 60_000,
    totalMovedBackMinor: 20_000,
    pendingTransactionCount: 1,
    activity: [
      {
        transactionId: "t1",
        reference: "ltx:allocation",
        type: "wallet_allocation",
        status: "succeeded",
        direction: "credit",
        amountMinor: 60_000,
        currency: "NGN",
        description: "Split allocation to Rent savings",
        createdAt: "2026-12-06T09:00:00.000Z",
        postedAt: "2026-12-06T09:00:00.000Z",
      },
      {
        transactionId: "t2",
        reference: "ltx:move",
        type: "wallet_to_salary",
        status: "pending",
        direction: "debit",
        amountMinor: 10_000,
        currency: "NGN",
        description: "Moved wallet funds to salary account",
        createdAt: "2026-12-07T09:00:00.000Z",
        postedAt: null,
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.listWallets.mockReset();
  mocks.getWalletDetail.mockReset();
  mocks.getOnboardingStatus.mockReset();
  mocks.redirect.mockClear();
  env.WALLET_TO_SALARY_ENABLED = true;
});

afterEach(() => {
  cleanup();
  env.WALLET_TO_SALARY_ENABLED = originalWalletToSalaryEnabled;
});

describe("wallets list page", () => {
  it("renders real wallet balances, target progress, linked rules and summary", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listWallets.mockResolvedValue([
      summary(),
      summary({
        id: "w2",
        name: "Rainy day",
        category: "emergency",
        targetAmountMinor: null,
        targetProgress: null,
        linkedRule: null,
        balance: {
          currency: "NGN",
          postedBalanceMinor: 0,
          pendingHoldMinor: 0,
          availableBalanceMinor: 0,
        },
      }),
    ]);

    render(await WalletsContent());

    expect(
      screen.getByRole("heading", { name: "Your wallets" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Create wallet" }).getAttribute("href"),
    ).toBe("/wallets/new");

    expect(screen.getByText("Rent savings")).toBeTruthy();
    expect(screen.getByText("Rainy day")).toBeTruthy();
    expect(
      screen.getAllByText(formatMinorUnits(80_000, "NGN")).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByRole("progressbar", {
        name: "Rent savings target progress",
      }).getAttribute("aria-valuenow"),
    ).toBe("45");
    expect(screen.getByText("Split rule: Rent rule")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByText("No target set")).toBeTruthy();
    expect(screen.getByText("No split rule linked")).toBeTruthy();

    const rentLink = screen.getByRole("link", { name: /Rent savings/ });
    expect(rentLink.getAttribute("href")).toBe("/wallets/w1");

    const summaryRegion = screen.getByRole("region", {
      name: "Wallet summary",
    });
    expect(within(summaryRegion).getByText("Total available")).toBeTruthy();
    expect(within(summaryRegion).getAllByText("1 of 2")).toHaveLength(2);
    expect(within(summaryRegion).getByText("Linked split rules")).toBeTruthy();
  });

  it("shows an honest empty state with a create wallet action", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listWallets.mockResolvedValue([]);

    render(await WalletsContent());

    expect(
      screen.getByRole("heading", { name: "No wallets yet" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Create your first wallet" }).getAttribute(
        "href",
      ),
    ).toBe("/wallets/new");
    expect(screen.queryByText("Total available")).toBeNull();
  });

  it("redirects signed-out users to sign in with the wallets return path", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(WalletsContent()).rejects.toThrow(
      "NEXT_REDIRECT:/sign-in?next=%2Fwallets",
    );
    expect(mocks.listWallets).not.toHaveBeenCalled();
  });
});

describe("wallet detail page", () => {
  it("renders balance, target progress, totals, linked rule, activity and move flow", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getWalletDetail.mockResolvedValue(detail());
    mocks.getOnboardingStatus.mockResolvedValue(onboarding("approved"));

    render(await WalletDetailContent({ walletId: "w1" }));

    expect(
      screen.getByRole("heading", { name: "Rent savings" }),
    ).toBeTruthy();
    expect(screen.getByText("Save for next year's rent")).toBeTruthy();
    expect(screen.getByText("Available balance")).toBeTruthy();
    expect(
      screen.getAllByText(formatMinorUnits(80_000, "NGN")).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("Posted balance")).toBeTruthy();
    expect(screen.getByText("Pending holds")).toBeTruthy();

    expect(screen.getByText("45% complete")).toBeTruthy();
    expect(
      screen.getByRole("progressbar", {
        name: "Rent savings target progress",
      }).getAttribute("aria-valuenow"),
    ).toBe("45");
    expect(screen.getByRole("button", { name: "Edit target" })).toBeTruthy();

    expect(screen.getByText("Lifetime totals")).toBeTruthy();
    expect(screen.getByText("Total allocated")).toBeTruthy();
    expect(screen.getByText("Moved back to salary")).toBeTruthy();
    expect(
      screen.getByText(formatMinorUnits(60_000, "NGN")),
    ).toBeTruthy();
    expect(
      screen.getByText(formatMinorUnits(20_000, "NGN")),
    ).toBeTruthy();
    expect(screen.getByText("1 pending")).toBeTruthy();

    expect(
      screen.getByRole("heading", { name: "Linked split rule" }),
    ).toBeTruthy();
    expect(screen.getByText("Rent rule")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(
      screen.getByText(`${formatMinorUnits(50_000, "NGN")} fixed`),
    ).toBeTruthy();

    const activity = screen.getByRole("region", { name: "Activity" });
    expect(within(activity).getByText("Allocation from salary")).toBeTruthy();
    expect(within(activity).getByText("Move to salary account")).toBeTruthy();
    expect(within(activity).getByText("Completed")).toBeTruthy();
    expect(within(activity).getByText("Pending")).toBeTruthy();

    expect(
      screen.getByRole("button", { name: "Move to salary account" }),
    ).toBeTruthy();
    expect(screen.queryByText("Locked until verified")).toBeNull();
  });

  it("shows a locked explanation instead of move controls when KYC is not approved", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getWalletDetail.mockResolvedValue(detail());
    mocks.getOnboardingStatus.mockResolvedValue(
      onboarding("pending_review"),
    );

    render(await WalletDetailContent({ walletId: "w1" }));

    expect(screen.getByText("Locked until verified")).toBeTruthy();
    expect(
      screen.getByRole("heading", {
        name: "Verify your identity to use wallet to salary moves",
      }),
    ).toBeTruthy();
    expect(screen.getByText(/Identity status: Pending review/)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Move to salary account" }),
    ).toBeNull();
  });

  it("renders wallet not found without leaking another user's wallet", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getWalletDetail.mockRejectedValue(
      new WalletError(404, "WALLET_NOT_FOUND", "Wallet not found."),
    );

    render(await WalletDetailContent({ walletId: "missing" }));

    expect(
      screen.getByRole("heading", { name: "Wallet not found" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Back to wallets" }).getAttribute(
        "href",
      ),
    ).toBe("/wallets");
    expect(mocks.getOnboardingStatus).not.toHaveBeenCalled();
  });

  it("redirects signed-out users to sign in with the wallet return path", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(
      WalletDetailContent({ walletId: "w1" }),
    ).rejects.toThrow(
      "NEXT_REDIRECT:/sign-in?next=%2Fwallets%2Fw1",
    );
    expect(mocks.getWalletDetail).not.toHaveBeenCalled();
  });

  it("hides move-to-salary controls when the capability is disabled", () => {
    env.WALLET_TO_SALARY_ENABLED = false;

    render(
      <WalletDetailPanel wallet={detail()} kycStatus="approved" />,
    );

    expect(
      screen.queryByRole("heading", { name: "Move to salary account" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Move to salary account" }),
    ).toBeNull();
  });

  it("shows add-target and empty-activity states for a new wallet", () => {
    render(
      <WalletDetailPanel
        wallet={detail({
          targetAmountMinor: null,
          targetProgress: null,
          linkedRule: null,
          totalAllocatedMinor: 0,
          totalMovedBackMinor: 0,
          pendingTransactionCount: 0,
          activity: [],
        })}
        kycStatus="approved"
      />,
    );

    expect(screen.getByRole("button", { name: "Add target" })).toBeTruthy();
    expect(screen.getByText("No target set")).toBeTruthy();
    expect(screen.getByText("No wallet activity yet")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Create split rule" }).getAttribute(
        "href",
      ),
    ).toBe("/split?destinationType=wallet&destinationId=w1&create=1");
  });
});
