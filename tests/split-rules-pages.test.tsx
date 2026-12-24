// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { SplitContent } from "@/app/split/page";
import { NewSplitRuleContent } from "@/app/split/new/page";
import { BeneficiaryLinkedRuleCard } from "@/components/beneficiaries/beneficiary-linked-rule-card";
import { WalletLinkedRuleCard } from "@/components/wallets/wallet-linked-rule-card";
import type { BeneficiaryView } from "@/lib/beneficiaries/view-types";
import type {
  SplitRulePreviewView,
  SplitRuleView,
} from "@/lib/split-rules/view-types";
import type { WalletSummaryView } from "@/lib/wallets/view-types";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  listSplitRules: vi.fn(),
  listWallets: vi.fn(),
  listBeneficiaries: vi.fn(),
  getOnboardingStatus: vi.fn(),
  previewManualSplit: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));

vi.mock("@/lib/split-rules/service", () => ({
  listSplitRules: mocks.listSplitRules,
}));

vi.mock("@/lib/wallets/service", () => ({
  listWallets: mocks.listWallets,
}));

vi.mock("@/lib/beneficiaries/service", () => ({
  listBeneficiaries: mocks.listBeneficiaries,
}));

vi.mock("@/lib/onboarding/service", () => ({
  getOnboardingStatus: mocks.getOnboardingStatus,
}));

vi.mock("@/lib/splits/service", () => ({
  previewManualSplit: mocks.previewManualSplit,
}));

const session = {
  user: { id: "u1", firstName: "Ada", name: "Ada Lovelace" },
};

const walletId = "11111111-1111-4111-8111-111111111111";
const beneficiaryId = "22222222-2222-4222-8222-222222222222";
const ruleId = "33333333-3333-4333-8333-333333333333";
const draftId = "44444444-4444-4444-8444-444444444444";

function wallet(overrides: Partial<WalletSummaryView> = {}): WalletSummaryView {
  return {
    id: walletId,
    name: "Rent savings",
    category: "rent",
    targetAmountMinor: null,
    description: null,
    currency: "NGN",
    balance: {
      currency: "NGN",
      postedBalanceMinor: 20_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 20_000,
    },
    targetProgress: null,
    linkedRule: null,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}

function beneficiary(
  overrides: Partial<BeneficiaryView> = {},
): BeneficiaryView {
  return {
    id: beneficiaryId,
    name: "Landlord",
    category: "rent",
    bankCode: "058",
    bankName: "Guaranty Trust Bank",
    accountNumberMasked: "••••••6789",
    accountName: "ADA OBI",
    narration: null,
    resolvedAt: null,
    deletedAt: null,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}

function rule(overrides: Partial<SplitRuleView> = {}): SplitRuleView {
  return {
    id: ruleId,
    name: "Rent rule",
    destinationType: "wallet",
    destinationId: walletId,
    destination: {
      type: "wallet",
      id: walletId,
      name: "Rent savings",
      category: "rent",
      currency: "NGN",
      bankCode: null,
      bankName: null,
      accountNumberMasked: null,
      accountName: null,
    },
    method: "fixed",
    value: 1_000_000,
    valueUnit: "minor",
    priority: 1,
    status: "active",
    activatedAt: "2026-12-01T09:00:00.000Z",
    deletedAt: null,
    readiness: { ready: true, blockers: [] },
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}

function preview() {
  return {
    canRun: true,
    requiresConfirmation: true,
    blockers: [],
    message: null,
    currency: "NGN",
    baseAmountMinor: 4_100_000,
    poolMinor: 4_100_000,
    availableBalanceMinor: 4_100_000,
    totalRequestedMinor: 1_000_000,
    totalAllocatedMinor: 1_000_000,
    allocatedWalletMinor: 1_000_000,
    allocatedBeneficiaryMinor: 0,
    skippedMinor: 0,
    remainderMinor: 3_100_000,
    allocations: [],
    reviewToken: "review-token",
    generatedAt: "2026-12-23T09:00:00.000Z",
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.listSplitRules.mockReset();
  mocks.listWallets.mockReset();
  mocks.listBeneficiaries.mockReset();
  mocks.getOnboardingStatus.mockReset();
  mocks.previewManualSplit.mockReset();
  mocks.redirect.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      jsonResponse({
        data: {
          preview: {
            rule: rule({ status: "draft" }),
            review: {
              ruleName: "Draft rent",
              destination: rule().destination,
              category: "rent",
              allocationMethod: "fixed",
              allocationValue: 1_000_000,
              valueUnit: "minor",
              priority: 1,
            },
            activation: {
              canActivate: true,
              requiresConfirmation: true,
              status: "draft",
              blockers: [],
              kycStatus: "approved",
              message: null,
              nextStep: null,
            },
          } satisfies SplitRulePreviewView,
        },
      }),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = "";
});

describe("SplitContent", () => {
  it("redirects signed-out users to sign in with the split return path", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(SplitContent()).rejects.toThrow(
      "NEXT_REDIRECT:/sign-in?next=%2Fsplit",
    );
    expect(mocks.listSplitRules).not.toHaveBeenCalled();
  });

  it("renders the rules workspace, priority order, destinations, and Run Now view", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listWallets.mockResolvedValue([wallet()]);
    mocks.listBeneficiaries.mockResolvedValue([beneficiary()]);
    mocks.getOnboardingStatus.mockResolvedValue({
      kyc: { status: "approved" },
    });
    mocks.previewManualSplit.mockResolvedValue(preview());
    mocks.listSplitRules.mockResolvedValue([
      rule({ id: "rule-2", name: "Family support", priority: 3, status: "paused" }),
      rule({
        id: draftId,
        name: "Travel fund",
        priority: 1,
        status: "draft",
        destinationType: "beneficiary",
        destinationId: beneficiaryId,
        destination: {
          type: "beneficiary",
          id: beneficiaryId,
          name: "Landlord",
          category: "rent",
          currency: null,
          bankCode: "058",
          bankName: "Guaranty Trust Bank",
          accountNumberMasked: "••••••6789",
          accountName: "ADA OBI",
        },
        readiness: { ready: false, blockers: ["RULE_NOT_ACTIVE"] },
      }),
      rule({ priority: 2 }),
    ]);

    render(await SplitContent());

    expect(screen.getByRole("heading", { name: "Split rules" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "New split rule" }),
    ).toBeTruthy();
    expect(screen.getByRole("tab", { name: /^All 3$/ })).toBeTruthy();
    const headings = screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual(["Travel fund", "Rent rule", "Family support"]);
    expect(screen.getAllByText("Beneficiary · Landlord").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Wallet · Rent savings").length).toBeGreaterThan(0);
    expect(mocks.previewManualSplit).toHaveBeenCalledWith("u1");
    expect(screen.getByRole("heading", { name: "Run Now" })).toBeTruthy();
    expect(screen.getAllByText("₦10,000.00").length).toBeGreaterThan(0);
  });

  it("renders empty states and the new rule entry points", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listSplitRules.mockResolvedValue([]);
    mocks.listWallets.mockResolvedValue([wallet()]);
    mocks.listBeneficiaries.mockResolvedValue([]);
    mocks.getOnboardingStatus.mockResolvedValue({
      kyc: { status: "approved" },
    });
    mocks.previewManualSplit.mockResolvedValue({
      ...preview(),
      canRun: false,
      blockers: ["NO_ACTIVE_RULES"],
      message: "Add and activate a split rule to run a manual split.",
      totalRequestedMinor: 0,
      totalAllocatedMinor: 0,
      remainderMinor: 4_100_000,
      allocations: [],
      reviewToken: null,
    });

    render(await SplitContent());

    expect(screen.getByRole("heading", { name: "No split rules yet" })).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Create your first split rule" })
        .getAttribute("href"),
    ).toBe("/split/new");
    expect(
      screen.getByText("Add and activate a split rule to run a manual split."),
    ).toBeTruthy();
  });

  it("opens the builder with a destination preselected from the query string", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listSplitRules.mockResolvedValue([]);
    mocks.listWallets.mockResolvedValue([wallet()]);
    mocks.listBeneficiaries.mockResolvedValue([beneficiary()]);
    mocks.getOnboardingStatus.mockResolvedValue({
      kyc: { status: "approved" },
    });
    mocks.previewManualSplit.mockRejectedValue(new Error("offline"));

    render(
      await SplitContent({
        searchParams: Promise.resolve({
          create: "1",
          destinationType: "wallet",
          destinationId: walletId,
        }),
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Create a split rule" }),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("Destination") as HTMLSelectElement).value,
    ).toBe(`wallet:${walletId}`);
    expect(
      screen.getByText("Run Now is temporarily unavailable. Try again shortly."),
    ).toBeTruthy();
  });

  it("redirects shortcut links to the existing rule when the destination already has one", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listSplitRules.mockResolvedValue([rule()]);
    mocks.listWallets.mockResolvedValue([wallet()]);
    mocks.listBeneficiaries.mockResolvedValue([beneficiary()]);
    mocks.getOnboardingStatus.mockResolvedValue({
      kyc: { status: "approved" },
    });
    mocks.previewManualSplit.mockResolvedValue(preview());

    await expect(
      SplitContent({
        searchParams: Promise.resolve({
          create: "1",
          destinationType: "wallet",
          destinationId: walletId,
        }),
      }),
    ).rejects.toThrow(`NEXT_REDIRECT:/split?edit=${ruleId}`);
    expect(mocks.redirect).toHaveBeenCalledWith(`/split?edit=${ruleId}`);
  });

  it("opens edit and review dialogs from query parameters", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listSplitRules.mockResolvedValue([rule()]);
    mocks.listWallets.mockResolvedValue([wallet()]);
    mocks.listBeneficiaries.mockResolvedValue([]);
    mocks.getOnboardingStatus.mockResolvedValue({
      kyc: { status: "approved" },
    });
    mocks.previewManualSplit.mockResolvedValue(preview());

    const { unmount } = render(
      await SplitContent({
        searchParams: Promise.resolve({ edit: ruleId }),
      }),
    );
    expect(
      screen.getByRole("dialog", { name: "Edit split rule" }),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("Rule name") as HTMLInputElement).value,
    ).toBe("Rent rule");
    unmount();

    mocks.listSplitRules.mockResolvedValue([
      rule({
        id: draftId,
        name: "Draft rent",
        status: "draft",
        readiness: { ready: false, blockers: ["RULE_NOT_ACTIVE"] },
      }),
    ]);
    render(
      await SplitContent({
        searchParams: Promise.resolve({ review: draftId }),
      }),
    );
    expect(
      screen.getByRole("dialog", { name: "Review and activate rule" }),
    ).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText("Ready to activate")).toBeTruthy();
    });
  });

  it("keeps Run Now locked when KYC is not approved", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listSplitRules.mockResolvedValue([]);
    mocks.listWallets.mockResolvedValue([wallet()]);
    mocks.listBeneficiaries.mockResolvedValue([]);
    mocks.getOnboardingStatus.mockResolvedValue({
      kyc: { status: "pending_review" },
    });

    render(await SplitContent());

    expect(
      screen.getByText(
        "Identity verification must be approved before you can run a split.",
      ),
    ).toBeTruthy();
    expect(mocks.previewManualSplit).not.toHaveBeenCalled();
  });
});

describe("NewSplitRuleContent", () => {
  it("redirects signed-out users and renders the protected builder", async () => {
    mocks.getSession.mockResolvedValue(null);
    await expect(NewSplitRuleContent()).rejects.toThrow(
      "NEXT_REDIRECT:/sign-in?next=%2Fsplit%2Fnew",
    );

    mocks.getSession.mockResolvedValue(session);
    mocks.listWallets.mockResolvedValue([wallet()]);
    mocks.listBeneficiaries.mockResolvedValue([beneficiary()]);

    render(await NewSplitRuleContent());

    expect(
      screen.getByRole("heading", { name: "Create a split rule" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Back to split rules/ }).getAttribute(
        "href",
      ),
    ).toBe("/split");
    const select = screen.getByLabelText("Destination");
    expect(select.textContent).toContain("Rent savings");
    expect(select.textContent).toContain("Landlord");
  });
});

describe("destination detail rule links", () => {
  it("links to the rule editor for reconfiguration while keeping the rules link", () => {
    const linkedRule = {
      id: ruleId,
      name: "Rent rule",
      method: "fixed" as const,
      value: 1_000_000,
      priority: 1,
      status: "active" as const,
      activatedAt: "2026-12-01T09:00:00.000Z",
      createdAt: "2026-12-01T09:00:00.000Z",
      updatedAt: "2026-12-01T09:00:00.000Z",
    };

    render(
      <>
        <WalletLinkedRuleCard
          walletId={walletId}
          linkedRule={linkedRule}
          currency="NGN"
        />
        <BeneficiaryLinkedRuleCard
          beneficiaryId={beneficiaryId}
          linkedRule={linkedRule}
        />
      </>,
    );

    expect(
      screen
        .getAllByRole("link", { name: "Reconfigure rule" })
        .map((link) => link.getAttribute("href")),
    ).toEqual([`/split?edit=${ruleId}`, `/split?edit=${ruleId}`]);
    expect(
      screen
        .getAllByRole("link", { name: "Manage split rules" })
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/split", "/split"]);
  });
});
