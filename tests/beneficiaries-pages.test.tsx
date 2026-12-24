// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { BeneficiaryError } from "@/lib/beneficiaries/errors";
import type {
  BeneficiaryDetailView,
  BeneficiaryView,
} from "@/lib/beneficiaries/view-types";
import { formatMinorUnits } from "@/lib/format/money";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  listBeneficiaries: vi.fn(),
  getBeneficiaryDetail: vi.fn(),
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

vi.mock("@/lib/beneficiaries/service", () => ({
  listBeneficiaries: mocks.listBeneficiaries,
  getBeneficiaryDetail: mocks.getBeneficiaryDetail,
}));

import { BeneficiariesContent } from "@/app/beneficiaries/page";
import {
  BeneficiaryDetailContent,
  BeneficiaryDetailPanel,
} from "@/app/beneficiaries/[id]/page";

const session = {
  user: { id: "u1", firstName: "Ada", name: "Ada Lovelace" },
};

function beneficiary(overrides: Partial<BeneficiaryView> = {}): BeneficiaryView {
  return {
    id: "b1",
    name: "Landlord",
    category: "rent",
    bankCode: "058",
    bankName: "Guaranty Trust Bank",
    accountNumberMasked: "••••••6789",
    accountName: "ADA OBI",
    narration: "Monthly rent",
    resolvedAt: "2026-12-01T09:00:00.000Z",
    deletedAt: null,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}

function detail(
  overrides: Partial<BeneficiaryDetailView> = {},
): BeneficiaryDetailView {
  return {
    ...beneficiary(),
    linkedRule: {
      id: "r1",
      name: "Landlord rule",
      method: "fixed",
      value: 50_000,
      priority: 1,
      status: "active",
      activatedAt: "2026-12-02T09:00:00.000Z",
      createdAt: "2026-12-02T09:00:00.000Z",
      updatedAt: "2026-12-02T09:00:00.000Z",
    },
    recentTransfers: [
      {
        id: "t1",
        providerReference: "trf:allocation-1",
        status: "succeeded",
        amountMinor: 50_000,
        feeMinor: 100,
        currency: "NGN",
        failureReason: null,
        bankCode: "058",
        accountNumberMasked: "••••••6789",
        accountName: "ADA OBI",
        createdAt: "2026-12-06T09:00:00.000Z",
        completedAt: "2026-12-06T09:05:00.000Z",
      },
      {
        id: "t2",
        providerReference: "trf:allocation-2",
        status: "failed",
        amountMinor: 25_000,
        feeMinor: 0,
        currency: "NGN",
        failureReason: "provider_rejected",
        bankCode: "058",
        accountNumberMasked: "••••••6789",
        accountName: "ADA OBI",
        createdAt: "2026-12-07T09:00:00.000Z",
        completedAt: "2026-12-07T09:02:00.000Z",
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.listBeneficiaries.mockReset();
  mocks.getBeneficiaryDetail.mockReset();
  mocks.redirect.mockClear();
});

afterEach(() => {
  cleanup();
});

describe("beneficiaries list page", () => {
  it("renders saved beneficiaries with verified account details and create action", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listBeneficiaries.mockResolvedValue([
      beneficiary(),
      beneficiary({
        id: "b2",
        name: "Mum",
        category: "family",
        bankCode: "035",
        bankName: "Wema Bank",
        accountNumberMasked: "••••••4321",
        accountName: "GRACE OBI",
        narration: null,
      }),
    ]);

    render(await BeneficiariesContent());

    expect(
      screen.getByRole("heading", { name: "Your beneficiaries" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Add beneficiary" })
        .getAttribute("href"),
    ).toBe("/beneficiaries/new");
    expect(screen.getByText("2 beneficiaries")).toBeTruthy();

    expect(screen.getByText("Landlord")).toBeTruthy();
    expect(screen.getByText("ADA OBI")).toBeTruthy();
    expect(screen.getByText("Guaranty Trust Bank")).toBeTruthy();
    expect(screen.getByText("••••••6789")).toBeTruthy();
    expect(screen.getByText("Monthly rent")).toBeTruthy();
    expect(screen.getByText("Mum")).toBeTruthy();
    expect(screen.getByText("GRACE OBI")).toBeTruthy();
    expect(screen.getByText("••••••4321")).toBeTruthy();
    expect(screen.getAllByText("Bank account verified")).toHaveLength(2);

    const landlordLink = screen.getByRole("link", { name: /Landlord/ });
    expect(landlordLink.getAttribute("href")).toBe("/beneficiaries/b1");
  });

  it("shows an honest empty state with an add beneficiary action", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listBeneficiaries.mockResolvedValue([]);

    render(await BeneficiariesContent());

    expect(
      screen.getByRole("heading", { name: "No beneficiaries yet" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Add your first beneficiary" })
        .getAttribute("href"),
    ).toBe("/beneficiaries/new");
    expect(screen.queryByText("Saved beneficiaries")).toBeNull();
  });

  it("redirects signed-out users to sign in with the beneficiaries return path", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(BeneficiariesContent()).rejects.toThrow(
      "NEXT_REDIRECT:/sign-in?next=%2Fbeneficiaries",
    );
    expect(mocks.listBeneficiaries).not.toHaveBeenCalled();
  });
});

describe("beneficiary detail page", () => {
  it("renders masked account details, linked rule, transfers and actions", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getBeneficiaryDetail.mockResolvedValue(detail());

    render(await BeneficiaryDetailContent({ beneficiaryId: "b1" }));

    expect(
      screen.getByRole("heading", { name: "Landlord" }),
    ).toBeTruthy();
    expect(screen.getAllByText("Rent").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("heading", { name: "Bank account" }),
    ).toBeTruthy();
    expect(screen.getByText("ADA OBI")).toBeTruthy();
    expect(screen.getAllByText("Guaranty Trust Bank").length).toBeGreaterThan(0);
    expect(screen.getByText("••••••6789")).toBeTruthy();
    expect(screen.getByText("Verified with bank")).toBeTruthy();
    expect(screen.getByText("Monthly rent")).toBeTruthy();
    expect(
      screen.getByText(/The full account number is encrypted/),
    ).toBeTruthy();

    expect(
      screen.getByRole("heading", { name: "Linked split rule" }),
    ).toBeTruthy();
    expect(screen.getByText("Landlord rule")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(
      screen.getByText(`${formatMinorUnits(50_000, "NGN")} fixed`),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Manage split rules" }).getAttribute(
        "href",
      ),
    ).toBe("/split");

    const transfers = screen.getByRole("region", { name: "Transfers" });
    expect(
      within(transfers).getAllByText("Payout to Landlord"),
    ).toHaveLength(2);
    expect(
      within(transfers).getByText(formatMinorUnits(50_000, "NGN")),
    ).toBeTruthy();
    expect(
      within(transfers).getByText(
        `Fee ${formatMinorUnits(100, "NGN")}`,
      ),
    ).toBeTruthy();
    expect(within(transfers).getByText("Completed")).toBeTruthy();
    expect(within(transfers).getByText("Failed")).toBeTruthy();
    expect(within(transfers).getByText("Reason: Provider rejected")).toBeTruthy();
    expect(
      within(transfers).getByText(/This payout did not complete/),
    ).toBeTruthy();
    expect(within(transfers).getByText("Ref trf:allocation-1")).toBeTruthy();

    expect(
      screen.getByRole("button", { name: "Edit beneficiary" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Remove beneficiary" }),
    ).toBeTruthy();
  });

  it("shows empty linked rule and transfer states with a create rule link", () => {
    render(
      <BeneficiaryDetailPanel
        beneficiary={detail({ linkedRule: null, recentTransfers: [] })}
      />,
    );

    expect(screen.getByText("No split rule linked")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Create split rule" }).getAttribute(
        "href",
      ),
    ).toBe(
      "/split?destinationType=beneficiary&destinationId=b1&create=1",
    );
    expect(
      screen.getByRole("heading", { name: "No transfers yet" }),
    ).toBeTruthy();
  });

  it("renders unverified account metadata honestly", () => {
    render(
      <BeneficiaryDetailPanel
        beneficiary={detail({ resolvedAt: null, accountName: null })}
      />,
    );

    expect(screen.getByText("Not resolved")).toBeTruthy();
    expect(screen.getByText("Not yet verified")).toBeTruthy();
    expect(screen.getByText("Not available")).toBeTruthy();
  });

  it("renders beneficiary not found without leaking another user's record", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getBeneficiaryDetail.mockRejectedValue(
      new BeneficiaryError(
        404,
        "BENEFICIARY_NOT_FOUND",
        "Beneficiary not found.",
      ),
    );

    render(await BeneficiaryDetailContent({ beneficiaryId: "missing" }));

    expect(
      screen.getByRole("heading", { name: "Beneficiary not found" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Back to beneficiaries" })
        .getAttribute("href"),
    ).toBe("/beneficiaries");
  });

  it("treats an invalid beneficiary id as not found", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getBeneficiaryDetail.mockRejectedValue(
      new BeneficiaryError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
      ),
    );

    render(await BeneficiaryDetailContent({ beneficiaryId: "not-a-uuid" }));

    expect(
      screen.getByRole("heading", { name: "Beneficiary not found" }),
    ).toBeTruthy();
  });

  it("redirects signed-out users to sign in with the beneficiary return path", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(
      BeneficiaryDetailContent({ beneficiaryId: "b1" }),
    ).rejects.toThrow(
      "NEXT_REDIRECT:/sign-in?next=%2Fbeneficiaries%2Fb1",
    );
    expect(mocks.getBeneficiaryDetail).not.toHaveBeenCalled();
  });
});
