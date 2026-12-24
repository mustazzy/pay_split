// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { SplitExecutionError } from "@/lib/splits/errors";
import type {
  SplitAllocationDetailView,
  SplitExecutionDetailView,
  SplitExecutionListView,
  SplitExecutionSummaryView,
  SplitLinkedTransactionView,
  SplitReceiptView,
} from "@/lib/splits/view-types";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  listSplitExecutions: vi.fn(),
  getSplitExecutionDetail: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));

vi.mock("@/lib/splits/history", () => ({
  listSplitExecutions: mocks.listSplitExecutions,
  getSplitExecutionDetail: mocks.getSplitExecutionDetail,
}));

import { SplitHistoryContent } from "@/app/split/history/page";
import {
  SplitHistoryDetailContent,
} from "@/app/split/history/[id]/page";
import { SplitHistoryDetailPanel } from "@/components/split-history/split-history-detail";

const session = {
  user: { id: "u1", firstName: "Ada", name: "Ada Lovelace" },
};

const executionId = "11111111-1111-4111-8111-111111111111";
const pendingExecutionId = "22222222-2222-4222-8222-222222222222";

function summary(
  overrides: Partial<SplitExecutionSummaryView> = {},
): SplitExecutionSummaryView {
  return {
    id: executionId,
    userId: "u1",
    salaryPaymentId: null,
    adminRunId: null,
    trigger: "manual",
    reference: "split:manual:exec-1",
    currency: "NGN",
    sourceAmountMinor: 1_000_000,
    allocatedWalletMinor: 300_000,
    allocatedBeneficiaryMinor: 500_000,
    skippedMinor: 200_000,
    pendingMinor: 0,
    remainderMinor: 200_000,
    status: "partially_completed",
    failureReason: "allocations_incomplete",
    createdAt: "2026-12-23T09:00:00.000Z",
    completedAt: "2026-12-23T09:01:00.000Z",
    updatedAt: "2026-12-23T09:01:00.000Z",
    ...overrides,
  };
}

function listView(
  overrides: Partial<SplitExecutionListView> = {},
): SplitExecutionListView {
  return {
    executions: [summary()],
    pagination: {
      limit: 10,
      offset: 0,
      total: 1,
      hasMore: false,
    },
    ...overrides,
  };
}

function walletTransaction(): SplitLinkedTransactionView {
  return {
    id: "txn-wallet-1",
    reference: "ltx:wallet-1",
    type: "wallet_allocation",
    status: "succeeded",
    statusReason: null,
    amountMinor: 300_000,
    currency: "NGN",
    description: "Split allocation to Rent savings",
    allocationId: "alloc-1",
    transferId: null,
    reversesTransactionId: null,
    createdAt: "2026-12-23T09:00:05.000Z",
    postedAt: "2026-12-23T09:00:05.000Z",
    completedAt: "2026-12-23T09:00:05.000Z",
    reversedAt: null,
  };
}

function beneficiaryTransaction(): SplitLinkedTransactionView {
  return {
    id: "txn-ben-1",
    reference: "ltx:ben-1",
    type: "beneficiary_transfer",
    status: "failed",
    statusReason: "provider_failed",
    amountMinor: 500_000,
    currency: "NGN",
    description: "Transfer to Landlord",
    allocationId: "alloc-2",
    transferId: "trf-1",
    reversesTransactionId: null,
    createdAt: "2026-12-23T09:00:06.000Z",
    postedAt: null,
    completedAt: null,
    reversedAt: null,
  };
}

function walletAllocation(): SplitAllocationDetailView {
  return {
    id: "alloc-1",
    executionId,
    ruleId: "rule-1",
    idempotencyRef: "alloc:1",
    ruleName: "Rent savings rule",
    destinationType: "wallet",
    destinationId: "wallet-1",
    destinationName: "Rent savings",
    method: "fixed",
    value: 300_000,
    priority: 1,
    requestedMinor: 300_000,
    availableBeforeMinor: 1_000_000,
    allocatedMinor: 300_000,
    status: "succeeded",
    skipReason: null,
    reason: null,
    ledgerTransactionId: "txn-wallet-1",
    transferId: null,
    createdAt: "2026-12-23T09:00:00.000Z",
    updatedAt: "2026-12-23T09:00:05.000Z",
    transaction: walletTransaction(),
    transfer: null,
  };
}

function beneficiaryAllocation(): SplitAllocationDetailView {
  return {
    id: "alloc-2",
    executionId,
    ruleId: "rule-2",
    idempotencyRef: "alloc:2",
    ruleName: "Landlord rent",
    destinationType: "beneficiary",
    destinationId: "beneficiary-1",
    destinationName: "Landlord",
    method: "percentage",
    value: 5_000,
    priority: 2,
    requestedMinor: 500_000,
    availableBeforeMinor: 700_000,
    allocatedMinor: 500_000,
    status: "failed",
    skipReason: null,
    reason: "rejected",
    ledgerTransactionId: "txn-ben-1",
    transferId: "trf-1",
    createdAt: "2026-12-23T09:00:00.000Z",
    updatedAt: "2026-12-23T09:00:06.000Z",
    transaction: beneficiaryTransaction(),
    transfer: {
      id: "trf-1",
      allocationId: "alloc-2",
      beneficiaryId: "beneficiary-1",
      provider: "hepaid",
      providerReference: "trf:provider-1",
      status: "failed",
      amountMinor: 500_000,
      feeMinor: 100,
      currency: "NGN",
      failureReason: "rejected",
      bankCode: "058",
      accountNumberMasked: "••••••6789",
      accountName: "ADA OBI",
      attemptCount: 1,
      lastReconciledAt: null,
      completedAt: null,
      createdAt: "2026-12-23T09:00:05.000Z",
      updatedAt: "2026-12-23T09:00:06.000Z",
    },
  };
}

function skippedAllocation(): SplitAllocationDetailView {
  return {
    id: "alloc-3",
    executionId,
    ruleId: "rule-3",
    idempotencyRef: "alloc:3",
    ruleName: "Emergency fund",
    destinationType: "wallet",
    destinationId: "wallet-2",
    destinationName: "Emergency",
    method: "fixed",
    value: 200_000,
    priority: 3,
    requestedMinor: 200_000,
    availableBeforeMinor: 150_000,
    allocatedMinor: 0,
    status: "skipped",
    skipReason: "insufficient_funds",
    reason: null,
    ledgerTransactionId: null,
    transferId: null,
    createdAt: "2026-12-23T09:00:00.000Z",
    updatedAt: "2026-12-23T09:00:00.000Z",
    transaction: null,
    transfer: null,
  };
}

function receipt(): SplitReceiptView {
  return {
    id: "receipt:txn-wallet-1",
    transactionId: "txn-wallet-1",
    allocationId: "alloc-1",
    reference: "ltx:wallet-1",
    type: "wallet_allocation",
    status: "succeeded",
    amountMinor: 300_000,
    currency: "NGN",
    issuedAt: "2026-12-23T09:00:05.000Z",
    source: "salary_account",
    destination: {
      type: "wallet",
      id: "wallet-1",
      name: "Rent savings",
    },
    description: "Split allocation to Rent savings",
  };
}

function detail(
  overrides: Partial<SplitExecutionDetailView> = {},
): SplitExecutionDetailView {
  return {
    ...summary({
      allocatedWalletMinor: 300_000,
      allocatedBeneficiaryMinor: 0,
      skippedMinor: 200_000,
      pendingMinor: 0,
      remainderMinor: 700_000,
    }),
    idempotencyKey: null,
    allocations: [walletAllocation(), beneficiaryAllocation(), skippedAllocation()],
    transactions: [walletTransaction(), beneficiaryTransaction()],
    receipts: [receipt()],
    ...overrides,
  };
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.listSplitExecutions.mockReset();
  mocks.getSplitExecutionDetail.mockReset();
  mocks.redirect.mockClear();
});

afterEach(() => {
  cleanup();
});

describe("split history list page", () => {
  it("renders executions with totals, status, breakdown links and filters", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listSplitExecutions.mockResolvedValue(listView());

    render(await SplitHistoryContent());

    expect(mocks.listSplitExecutions).toHaveBeenCalledWith("u1", {
      limit: 10,
      offset: 0,
      status: "all",
      trigger: "all",
    });
    expect(
      screen.getByRole("heading", { name: "Split history" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Split rules" })
        .getAttribute("href"),
    ).toBe("/split");
    expect(screen.getByText("Run Now split")).toBeTruthy();
    expect(screen.getAllByText("Partially completed").length).toBeGreaterThan(0);
    expect(screen.getByText("Salary used")).toBeTruthy();
    expect(screen.getByText("To wallets")).toBeTruthy();
    expect(screen.getByText("To beneficiaries")).toBeTruthy();
    expect(screen.getByText("Remaining salary")).toBeTruthy();
    expect(screen.getByText(/Skipped:/)).toBeTruthy();
    expect(
      screen.getByText(/Some rules were skipped or a transfer did not finish/),
    ).toBeTruthy();
    expect(
      screen.getByText(/update the affected rule or destination/),
    ).toBeTruthy();
    expect(screen.getByText("Showing 1 to 1 of 1 execution")).toBeTruthy();

    expect(
      screen
        .getByRole("link", { name: /View breakdown for run now split/ })
        .getAttribute("href"),
    ).toBe(`/split/history/${executionId}`);

    const statusNav = screen.getByRole("navigation", {
      name: "Filter by status",
    });
    expect(
      within(statusNav)
        .getByRole("link", { name: "Failed" })
        .getAttribute("href"),
    ).toBe("/split/history?status=failed");
    const triggerNav = screen.getByRole("navigation", {
      name: "Filter by trigger",
    });
    expect(
      within(triggerNav)
        .getByRole("link", { name: "Automatic" })
        .getAttribute("href"),
    ).toBe("/split/history?trigger=automatic");
    expect(
      screen.getByRole("button", { name: "Previous" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen.getByRole("button", { name: "Next" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("passes filters and offset to the API and preserves them in links", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listSplitExecutions.mockResolvedValue(
      listView({
        executions: [summary({ status: "failed", failureReason: "allocations_failed" })],
        pagination: { limit: 10, offset: 10, total: 25, hasMore: true },
      }),
    );

    render(
      await SplitHistoryContent({
        searchParams: Promise.resolve({
          status: "failed",
          trigger: "manual",
          offset: "10",
        }),
      }),
    );

    expect(mocks.listSplitExecutions).toHaveBeenCalledWith("u1", {
      limit: 10,
      offset: 10,
      status: "failed",
      trigger: "manual",
    });
    expect(screen.getByText("Showing 11 to 11 of 25 executions")).toBeTruthy();
    expect(screen.getByText("Page 2 of 3")).toBeTruthy();

    const statusNav = screen.getByRole("navigation", {
      name: "Filter by status",
    });
    const failedFilter = within(statusNav).getByRole("link", {
      name: "Failed",
    });
    expect(failedFilter.getAttribute("aria-current")).toBe("true");
    expect(
      within(statusNav)
        .getByRole("link", { name: "Completed" })
        .getAttribute("href"),
    ).toBe("/split/history?status=successful&trigger=manual");

    const triggerNav = screen.getByRole("navigation", {
      name: "Filter by trigger",
    });
    expect(
      within(triggerNav)
        .getByRole("link", { name: "Automatic" })
        .getAttribute("href"),
    ).toBe("/split/history?status=failed&trigger=automatic");

    expect(
      screen.getByRole("link", { name: "Clear filters" }).getAttribute("href"),
    ).toBe("/split/history");
    expect(
      screen.getByRole("link", { name: "Previous" }).getAttribute("href"),
    ).toBe("/split/history?status=failed&trigger=manual");
    expect(
      screen.getByRole("link", { name: "Next" }).getAttribute("href"),
    ).toBe("/split/history?status=failed&trigger=manual&offset=20");
  });

  it("normalizes invalid filters and offsets into a safe default query", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listSplitExecutions.mockResolvedValue(listView());

    render(
      await SplitHistoryContent({
        searchParams: Promise.resolve({
          status: "unknown",
          trigger: "invalid",
          offset: "-4",
        }),
      }),
    );

    expect(mocks.listSplitExecutions).toHaveBeenCalledWith("u1", {
      limit: 10,
      offset: 0,
      status: "all",
      trigger: "all",
    });
  });

  it("shows an honest empty state with a setup action", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listSplitExecutions.mockResolvedValue(
      listView({
        executions: [],
        pagination: { limit: 10, offset: 0, total: 0, hasMore: false },
      }),
    );

    render(await SplitHistoryContent());

    expect(
      screen.getByRole("heading", { name: "No split history yet" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Set up split rules" })
        .getAttribute("href"),
    ).toBe("/split");
    expect(screen.getByText("No split executions found")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Split history pages" })).toBeNull();
  });

  it("shows a filtered empty state with a clear filters action", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listSplitExecutions.mockResolvedValue(
      listView({
        executions: [],
        pagination: { limit: 10, offset: 0, total: 0, hasMore: false },
      }),
    );

    render(
      await SplitHistoryContent({
        searchParams: Promise.resolve({ status: "failed" }),
      }),
    );

    expect(
      screen.getByRole("heading", {
        name: "No executions match these filters",
      }),
    ).toBeTruthy();
    const clearLinks = screen.getAllByRole("link", { name: "Clear filters" });
    expect(clearLinks.length).toBeGreaterThanOrEqual(1);
    for (const link of clearLinks) {
      expect(link.getAttribute("href")).toBe("/split/history");
    }
  });

  it("shows an empty page state when the offset is past the end", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listSplitExecutions.mockResolvedValue(
      listView({
        executions: [],
        pagination: { limit: 10, offset: 20, total: 5, hasMore: false },
      }),
    );

    render(
      await SplitHistoryContent({
        searchParams: Promise.resolve({ offset: "20" }),
      }),
    );

    expect(
      screen.getByRole("heading", { name: "No executions on this page" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Back to latest executions" })
        .getAttribute("href"),
    ).toBe("/split/history");
  });

  it("redirects signed-out users to sign in with the history return path", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(SplitHistoryContent()).rejects.toThrow(
      "NEXT_REDIRECT:/sign-in?next=%2Fsplit%2Fhistory",
    );
    expect(mocks.listSplitExecutions).not.toHaveBeenCalled();
  });
});

describe("split history detail page", () => {
  it("renders the full breakdown with reasons, statuses, transactions and receipts", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getSplitExecutionDetail.mockResolvedValue(detail());

    render(await SplitHistoryDetailContent({ executionId }));

    expect(mocks.getSplitExecutionDetail).toHaveBeenCalledWith("u1", executionId);
    expect(
      screen.getByRole("heading", { name: "Run Now split" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "All split history" }).getAttribute(
        "href",
      ),
    ).toBe("/split/history");
    expect(screen.getAllByText("Partially completed").length).toBeGreaterThan(0);
    expect(screen.getByText("Review this split")).toBeTruthy();
    expect(
      screen.getByText(/Some rules were skipped or a transfer did not finish/),
    ).toBeTruthy();

    const summaryRegion = screen.getByRole("region", {
      name: "Salary used for this split",
    });
    expect(
      within(summaryRegion).getByText("Salary used for this split"),
    ).toBeTruthy();
    expect(within(summaryRegion).getByText("Allocated to wallets")).toBeTruthy();
    expect(
      within(summaryRegion).getByText("Transferred to beneficiaries"),
    ).toBeTruthy();
    expect(within(summaryRegion).getByText("Skipped requested")).toBeTruthy();
    expect(within(summaryRegion).getByText("Remaining salary")).toBeTruthy();

    const breakdown = screen.getByRole("region", {
      name: "Allocation breakdown",
    });
    expect(within(breakdown).getByText("Rent savings rule")).toBeTruthy();
    expect(within(breakdown).getByText("Landlord rent")).toBeTruthy();
    expect(within(breakdown).getByText("Emergency fund")).toBeTruthy();
    expect(within(breakdown).getByText("Priority 1")).toBeTruthy();
    expect(within(breakdown).getByText("Priority 2")).toBeTruthy();
    expect(within(breakdown).getByText("Priority 3")).toBeTruthy();
    expect(within(breakdown).getAllByText("Requested").length).toBe(3);
    expect(within(breakdown).getAllByText("Allocated").length).toBe(3);
    expect(
      within(breakdown).getByText("50% of salary"),
    ).toBeTruthy();
    expect(within(breakdown).getByText("Fixed ₦3,000.00")).toBeTruthy();
    expect(within(breakdown).getByText("Skipped rule")).toBeTruthy();
    expect(
      within(breakdown).getByText(
        "Not enough available salary was left to fund this rule.",
      ),
    ).toBeTruthy();
    expect(
      within(breakdown).getByText(
        /Available before this rule: ₦1,500\.00\./,
      ),
    ).toBeTruthy();
    expect(
      within(breakdown).getByText(
        "Reason: The provider rejected this transfer.",
      ),
    ).toBeTruthy();
    expect(
      within(breakdown).getByText(
        "Latest update: The provider rejected this transfer.",
      ),
    ).toBeTruthy();
    expect(
      within(breakdown).getByText(
        "Reason: The provider could not complete this transfer.",
      ),
    ).toBeTruthy();
    expect(
      within(breakdown).getByText("ADA OBI · ••••••6789"),
    ).toBeTruthy();
    expect(
      within(breakdown)
        .getAllByRole("link", { name: "View transaction" })
        .map((link) => link.getAttribute("href")),
    ).toContain("/transactions?transaction=txn-wallet-1");

    const transactionsRegion = screen.getByRole("region", {
      name: "Transactions",
    });
    expect(within(transactionsRegion).getByText("Wallet allocation")).toBeTruthy();
    expect(within(transactionsRegion).getByText("Beneficiary transfer")).toBeTruthy();
    expect(
      within(transactionsRegion)
        .getAllByRole("link", { name: "View transaction" })
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/transactions?transaction=txn-wallet-1",
      "/transactions?transaction=txn-ben-1",
    ]);

    const receiptsRegion = screen.getByRole("region", { name: "Receipts" });
    expect(
      within(receiptsRegion).getByText("Receipt for Rent savings"),
    ).toBeTruthy();
    expect(
      within(receiptsRegion)
        .getByRole("link", { name: /View receipt for Rent savings/ })
        .getAttribute("href"),
    ).toBe("/transactions?transaction=txn-wallet-1&receipt=1");
    const historicalRegion = screen.getByRole("region", {
      name: "Historical record",
    });
    expect(
      within(historicalRegion).getByText(
        /This breakdown is a permanent snapshot/,
      ),
    ).toBeTruthy();
  });

  it("renders pending transfer status without failure copy", async () => {
    mocks.getSession.mockResolvedValue(session);
    const pendingAllocation: SplitAllocationDetailView = {
      ...beneficiaryAllocation(),
      status: "processing",
      reason: null,
      transfer: {
        ...beneficiaryAllocation().transfer!,
        status: "processing",
        failureReason: null,
      },
      transaction: {
        ...beneficiaryTransaction(),
        status: "processing",
        statusReason: null,
      },
    };
    mocks.getSplitExecutionDetail.mockResolvedValue(
      detail({
        id: pendingExecutionId,
        status: "pending",
        failureReason: null,
        pendingMinor: 500_000,
        allocatedBeneficiaryMinor: 500_000,
        remainderMinor: 200_000,
        allocations: [walletAllocation(), pendingAllocation, skippedAllocation()],
        receipts: [receipt()],
      }),
    );

    render(
      await SplitHistoryDetailContent({ executionId: pendingExecutionId }),
    );

    expect(
      screen.getByText(/is still awaiting confirmation/),
    ).toBeTruthy();
    expect(
      screen.getByText(/This split is queued and has not started yet/),
    ).toBeTruthy();
    expect(
      screen.getByText(/Do not send a duplicate payment/),
    ).toBeTruthy();
    expect(screen.queryByText("This split did not complete")).toBeNull();
    expect(screen.queryByText("Review this split")).toBeNull();
    const breakdown = screen.getByRole("region", {
      name: "Allocation breakdown",
    });
    expect(within(breakdown).getAllByText("Processing").length).toBeGreaterThanOrEqual(2);
    expect(within(breakdown).getByText("Transfer")).toBeTruthy();
    expect(within(breakdown).queryByText(/Latest update/)).toBeNull();
  });

  it("shows empty transaction, receipt and allocation states honestly", () => {
    render(
      <SplitHistoryDetailPanel
        execution={detail({
          allocations: [],
          transactions: [],
          receipts: [],
          allocatedWalletMinor: 0,
          allocatedBeneficiaryMinor: 0,
          skippedMinor: 0,
          remainderMinor: 1_000_000,
          status: "failed",
          failureReason: "allocations_failed",
        })}
      />,
    );

    expect(screen.getByText("This split did not complete")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "No allocations recorded" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "No transactions linked" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "No receipts for this split" }),
    ).toBeTruthy();
  });

  it("renders not found for a missing execution", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getSplitExecutionDetail.mockRejectedValue(
      new SplitExecutionError(404, "EXECUTION_NOT_FOUND", "Split execution not found."),
    );

    render(await SplitHistoryDetailContent({ executionId: "missing" }));

    expect(
      screen.getByRole("heading", { name: "Split execution not found" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Back to split history" })
        .getAttribute("href"),
    ).toBe("/split/history");
  });

  it("treats an invalid execution id as not found", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getSplitExecutionDetail.mockRejectedValue(
      new SplitExecutionError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
      ),
    );

    render(await SplitHistoryDetailContent({ executionId: "not-a-uuid" }));

    expect(
      screen.getByRole("heading", { name: "Split execution not found" }),
    ).toBeTruthy();
  });

  it("redirects signed-out users to sign in with the execution return path", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(
      SplitHistoryDetailContent({ executionId }),
    ).rejects.toThrow(
      `NEXT_REDIRECT:/sign-in?next=%2Fsplit%2Fhistory%2F${executionId}`,
    );
    expect(mocks.getSplitExecutionDetail).not.toHaveBeenCalled();
  });
});
