// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { SplitExecutionDetailView } from "@/lib/splits/view-types";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  listAdminUsers: vi.fn(),
  getAdminUserDetail: vi.fn(),
  getAdminPayInPreview: vi.fn(),
  listAdminRuns: vi.fn(),
  getAdminRunDetail: vi.fn(),
  listAdminSalaryTransactions: vi.fn(),
  getAdminSalaryTransactionDetail: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));

vi.mock("@/lib/admin/users", () => ({
  listAdminUsers: mocks.listAdminUsers,
  getAdminUserDetail: mocks.getAdminUserDetail,
}));

vi.mock("@/lib/admin/payins", () => ({
  getAdminPayInPreview: mocks.getAdminPayInPreview,
  listAdminRuns: mocks.listAdminRuns,
  getAdminRunDetail: mocks.getAdminRunDetail,
}));

vi.mock("@/lib/admin/transactions", () => ({
  listAdminSalaryTransactions: mocks.listAdminSalaryTransactions,
  getAdminSalaryTransactionDetail: mocks.getAdminSalaryTransactionDetail,
}));

import AdminUsersPage from "@/app/admin/users/page";
import AdminUserDetailPage from "@/app/admin/users/[id]/page";
import AdminTransactionsPage from "@/app/admin/transactions/page";
import AdminTransactionDetailPage from "@/app/admin/transactions/[id]/page";
import AdminPayInPage from "@/app/admin/payin/page";
import AdminRunsPage from "@/app/admin/runs/page";
import AdminRunDetailPage from "@/app/admin/runs/[id]/page";

const adminSession = {
  user: {
    id: "admin-1",
    firstName: "Ada",
    email: "admin@paysplit.test",
    role: "admin",
  },
};

const eligibleSummary = {
  id: "user-eligible",
  firstName: "Ada",
  lastName: "Lovelace",
  name: "Ada Lovelace",
  email: "ada@example.test",
  emailVerified: true,
  kycStatus: "approved" as const,
  verified: true,
  salaryAccountStatus: "active" as const,
  salaryAccountNumberMasked: "••••••5678",
  eligibility: { eligible: true, reasonCode: null, reason: null },
  createdAt: "2026-12-20T10:00:00.000Z",
};

const ineligibleSummary = {
  ...eligibleSummary,
  id: "user-ineligible",
  name: "Grace Hopper",
  email: "grace@example.test",
  kycStatus: "pending_review" as const,
  verified: false,
  eligibility: {
    eligible: false,
    reasonCode: "KYC_NOT_APPROVED",
    reason: "KYC is not approved (pending review).",
  },
};

function allocation(
  overrides: Partial<
    SplitExecutionDetailView["allocations"][number]
  > = {},
): SplitExecutionDetailView["allocations"][number] {
  return {
    id: "alloc-1",
    executionId: "exec-1",
    ruleId: "rule-1",
    idempotencyRef: "alloc:exec-1:rule-1",
    ruleName: "Rent rule",
    destinationType: "wallet",
    destinationId: "wallet-1",
    destinationName: "Rent",
    method: "fixed",
    value: 100_000,
    priority: 1,
    requestedMinor: 100_000,
    availableBeforeMinor: 500_000,
    allocatedMinor: 100_000,
    status: "succeeded",
    skipReason: null,
    reason: null,
    ledgerTransactionId: null,
    transferId: null,
    createdAt: "2026-12-21T10:00:00.000Z",
    updatedAt: "2026-12-21T10:00:00.000Z",
    transaction: null,
    transfer: null,
    ...overrides,
  };
}

function execution(
  overrides: Partial<SplitExecutionDetailView> = {},
): SplitExecutionDetailView {
  return {
    id: "exec-1",
    userId: "user-eligible",
    salaryPaymentId: "payment-1",
    adminRunId: "run-1",
    trigger: "admin",
    reference: "split:admin:payment-1",
    idempotencyKey: "split:admin:payment-1",
    currency: "NGN",
    sourceAmountMinor: 500_000,
    allocatedWalletMinor: 400_000,
    allocatedBeneficiaryMinor: 0,
    skippedMinor: 0,
    pendingMinor: 0,
    remainderMinor: 100_000,
    status: "partially_completed",
    failureReason: null,
    createdAt: "2026-12-21T10:00:00.000Z",
    completedAt: "2026-12-21T10:00:01.000Z",
    updatedAt: "2026-12-21T10:00:01.000Z",
    allocations: [
      allocation(),
      allocation({
        id: "alloc-2",
        ruleId: "rule-2",
        ruleName: "Savings rule",
        destinationId: "wallet-2",
        destinationName: "Savings",
        priority: 2,
        requestedMinor: 400_000,
        allocatedMinor: 0,
        status: "skipped",
        skipReason: "insufficient_funds",
      }),
    ],
    transactions: [],
    receipts: [],
    ...overrides,
  };
}

const transactionSummary = {
  id: "payment-1",
  userId: "user-eligible",
  userName: "Ada Lovelace",
  userEmail: "ada@example.test",
  salaryAccountMasked: "••••••5678",
  provider: "hepaid",
  providerReference: "payin:run-1",
  providerTransactionId: "admin-test-payin:run-1",
  amountMinor: 500_000,
  feeMinor: 0,
  currency: "NGN",
  status: "confirmed" as const,
  paidAt: "2026-12-21T10:00:00.000Z",
  confirmedAt: "2026-12-21T10:00:00.000Z",
  createdAt: "2026-12-21T10:00:00.000Z",
};

beforeEach(() => {
  mocks.getSession.mockResolvedValue(adminSession);
  mocks.listAdminUsers.mockReset();
  mocks.getAdminUserDetail.mockReset();
  mocks.getAdminPayInPreview.mockReset();
  mocks.listAdminRuns.mockReset();
  mocks.getAdminRunDetail.mockReset();
  mocks.listAdminSalaryTransactions.mockReset();
  mocks.getAdminSalaryTransactionDetail.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("admin users screens", () => {
  it("lists users with eligibility reasons and only links eligible users for pay-in", async () => {
    mocks.listAdminUsers.mockResolvedValue({
      users: [eligibleSummary, ineligibleSummary],
      pagination: { limit: 25, offset: 0, total: 2, hasMore: false },
    });

    render(
      await AdminUsersPage({ searchParams: Promise.resolve({}) }),
    );

    expect(
      screen.getByRole("heading", { name: "Users" }),
    ).toBeTruthy();
    expect(screen.getByText("KYC is not approved (pending review).")).toBeTruthy();
    expect(
      screen.getAllByRole("link", { name: "View" })[0].getAttribute("href"),
    ).toBe("/admin/users/user-eligible");
  });

  it("renders user detail with masked account, destinations and executions", async () => {
    mocks.getAdminUserDetail.mockResolvedValue({
      user: {
        id: "user-eligible",
        firstName: "Ada",
        lastName: "Lovelace",
        name: "Ada Lovelace",
        email: "ada@example.test",
        emailVerified: true,
        role: "customer",
        createdAt: "2026-12-20T10:00:00.000Z",
      },
      profile: {
        countryCode: "NG",
        countryName: "Nigeria",
        phone: "08012345678",
        expectedSalaryDay: 25,
        kycStatus: "approved",
        createdAt: "2026-12-20T10:00:00.000Z",
      },
      verification: {
        id: "kyc-1",
        idType: "bvn",
        idLast4: "1234",
        status: "approved",
        livenessStatus: "passed",
        submittedAt: "2026-12-20T10:00:00.000Z",
        approvedAt: "2026-12-20T10:01:00.000Z",
        failureReason: null,
      },
      salaryAccount: {
        id: "account-1",
        status: "active",
        bankName: "Wema Bank",
        bankCode: "035",
        accountName: "Ada Lovelace",
        accountNumberMasked: "••••••5678",
        currency: "NGN",
        provisionedAt: "2026-12-20T10:02:00.000Z",
        createdAt: "2026-12-20T10:02:00.000Z",
      },
      eligibility: { eligible: true, reasonCode: null, reason: null },
      destinations: [
        {
          type: "wallet",
          id: "wallet-1",
          name: "Rent",
          category: "rent",
          bankName: null,
          accountNumberMasked: null,
          targetAmountMinor: null,
          deletedAt: null,
          createdAt: "2026-12-20T10:03:00.000Z",
          rule: {
            id: "rule-1",
            name: "Rent rule",
            method: "fixed",
            value: 100_000,
            priority: 1,
            status: "active",
            deletedAt: null,
            createdAt: "2026-12-20T10:03:00.000Z",
            outcomes: [
              {
                executionId: "exec-1",
                executionReference: "split:admin:payment-1",
                executionStatus: "successful",
                triggeredAt: "2026-12-21T10:00:00.000Z",
                status: "succeeded",
                requestedMinor: 100_000,
                allocatedMinor: 100_000,
                skipReason: null,
                reason: null,
              },
            ],
          },
        },
      ],
      salaryTransactions: [transactionSummary],
      recentTransactions: [],
      recentExecutions: [],
    });

    render(
      await AdminUserDetailPage({
        params: Promise.resolve({ id: "user-eligible" }),
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Ada Lovelace" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Start a test pay-in" }).getAttribute(
        "href",
      ),
    ).toBe("/admin/payin?userId=user-eligible");
    expect(screen.getByText("••••••5678")).toBeTruthy();
    expect(screen.getByText("Rent rule")).toBeTruthy();
  });

  it("does not offer pay-in for an ineligible user and explains why", async () => {
    mocks.getAdminUserDetail.mockResolvedValue({
      user: {
        id: "user-ineligible",
        firstName: "Grace",
        lastName: "Hopper",
        name: "Grace Hopper",
        email: "grace@example.test",
        emailVerified: true,
        role: "customer",
        createdAt: "2026-12-20T10:00:00.000Z",
      },
      profile: {
        countryCode: null,
        countryName: null,
        phone: null,
        expectedSalaryDay: null,
        kycStatus: "pending_review",
        createdAt: "2026-12-20T10:00:00.000Z",
      },
      verification: null,
      salaryAccount: null,
      eligibility: {
        eligible: false,
        reasonCode: "KYC_NOT_APPROVED",
        reason: "KYC is not approved (pending review).",
      },
      destinations: [],
      salaryTransactions: [],
      recentTransactions: [],
      recentExecutions: [],
    });

    render(
      await AdminUserDetailPage({
        params: Promise.resolve({ id: "user-ineligible" }),
      }),
    );

    expect(
      screen.queryByRole("link", { name: "Start a test pay-in" }),
    ).toBeNull();
    expect(
      screen.getByText(
        "Pay-in unavailable: KYC is not approved (pending review).",
      ),
    ).toBeTruthy();
  });
});

describe("admin transactions screens", () => {
  it("renders the salary transaction list with filters", async () => {
    mocks.listAdminSalaryTransactions.mockResolvedValue({
      transactions: [transactionSummary],
      pagination: { limit: 25, offset: 0, total: 1, hasMore: false },
    });

    render(
      await AdminTransactionsPage({
        searchParams: Promise.resolve({ status: "confirmed" }),
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Salary transactions" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Ada Lovelace" }).getAttribute("href"),
    ).toBe("/admin/users/user-eligible");
    expect(
      screen.getByRole("link", { name: "View" }).getAttribute("href"),
    ).toBe("/admin/transactions/payment-1");
  });

  it("renders transaction detail with the split breakdown and skip reasons", async () => {
    mocks.getAdminSalaryTransactionDetail.mockResolvedValue({
      ...transactionSummary,
      sender: null,
      splitExecution: execution(),
      adminRunIds: ["run-1"],
    });

    render(
      await AdminTransactionDetailPage({
        params: Promise.resolve({ id: "payment-1" }),
      }),
    );

    expect(screen.getByText("payin:run-1")).toBeTruthy();
    expect(screen.getByText("Admin pay-in breakdown")).toBeTruthy();
    expect(screen.getByText("Savings rule")).toBeTruthy();
    expect(screen.getByText("insufficient funds")).toBeTruthy();
    expect(screen.getByRole("link", { name: "run-1" }).getAttribute("href")).toBe(
      "/admin/runs/run-1",
    );
  });
});

describe("admin pay-in screens", () => {
  it("shows eligible users as selectable and ineligible users with a reason", async () => {
    mocks.listAdminUsers.mockResolvedValue({
      users: [eligibleSummary, ineligibleSummary],
      pagination: { limit: 20, offset: 0, total: 2, hasMore: false },
    });

    render(await AdminPayInPage({ searchParams: Promise.resolve({}) }));

    expect(
      screen.getByRole("link", { name: "Select" }).getAttribute("href"),
    ).toBe("/admin/payin?userId=user-eligible");
    expect(screen.getByText("Not selectable")).toBeTruthy();
    expect(screen.getByText("KYC is not approved (pending review).")).toBeTruthy();
  });

  it("renders the pay-in review with active rules and the submit form", async () => {
    mocks.getAdminPayInPreview.mockResolvedValue({
      user: {
        id: "user-eligible",
        name: "Ada Lovelace",
        email: "ada@example.test",
      },
      eligibility: { eligible: true, reasonCode: null, reason: null },
      salaryAccount: {
        id: "account-1",
        status: "active",
        bankName: "Wema Bank",
        bankCode: "035",
        accountName: "Ada Lovelace",
        accountNumberMasked: "••••••5678",
        currency: "NGN",
        provisionedAt: "2026-12-20T10:02:00.000Z",
        createdAt: "2026-12-20T10:02:00.000Z",
      },
      activeRules: [
        {
          ruleId: "rule-1",
          ruleName: "Rent rule",
          priority: 1,
          method: "fixed",
          value: 100_000,
          destinationType: "wallet",
          destinationName: "Rent",
          requestedMinor: 100_000,
          allocatedMinor: 100_000,
          status: "planned",
          skipReason: null,
        },
      ],
      currency: "NGN",
      amountMinor: 500_000,
      totals: {
        requestedMinor: 100_000,
        allocatedMinor: 100_000,
        skippedMinor: 0,
        remainderMinor: 400_000,
      },
      ready: true,
    });

    render(
      await AdminPayInPage({
        searchParams: Promise.resolve({
          userId: "user-eligible",
          amount: "5000",
        }),
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Ada Lovelace" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Submit test pay-in" }),
    ).toBeTruthy();
    expect(screen.getByText("Rent rule")).toBeTruthy();
    expect(screen.getByText("Test activity", { exact: false })).toBeTruthy();
  });
});

describe("admin runs screens", () => {
  it("renders the runs list and run detail with per-rule results", async () => {
    const run = {
      id: "run-1",
      adminUserId: "admin-1",
      adminName: "Ada Admin",
      userId: "user-eligible",
      userName: "Ada Lovelace",
      userEmail: "ada@example.test",
      type: "salary_payin",
      amountMinor: 500_000,
      submittedAmountMinor: 500_000,
      confirmedAmountMinor: 500_000,
      currency: "NGN",
      providerReference: "payin:run-1",
      providerTransactionId: "admin-test-payin:run-1",
      status: "completed" as const,
      salaryPaymentId: "payment-1",
      splitExecutionId: "exec-1",
      isTest: true,
      createdAt: "2026-12-21T10:00:00.000Z",
      updatedAt: "2026-12-21T10:00:01.000Z",
    };

    mocks.listAdminRuns.mockResolvedValue({
      runs: [run],
      pagination: { limit: 25, offset: 0, total: 1, hasMore: false },
    });

    const listResult = render(
      await AdminRunsPage({ searchParams: Promise.resolve({}) }),
    );
    expect(screen.getByRole("heading", { name: "Admin runs" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Ada Lovelace" }).getAttribute("href"),
    ).toBe("/admin/runs/run-1");
    listResult.unmount();

    mocks.getAdminRunDetail.mockResolvedValue({
      ...run,
      result: { remainderMinor: 100_000 },
      salaryPayment: { ...transactionSummary, sender: null, splitExecution: null, adminRunIds: [] },
      splitExecution: execution(),
    });

    render(
      await AdminRunDetailPage({ params: Promise.resolve({ id: "run-1" }) }),
    );
    expect(screen.getByText("Test activity")).toBeTruthy();
    expect(screen.getByText("Admin pay-in breakdown")).toBeTruthy();
    expect(screen.getByText("insufficient funds")).toBeTruthy();
  });
});
