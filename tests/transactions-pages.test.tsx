// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { StatementDownloadCard } from "@/components/transactions/statement-download-card";
import { TransactionsLoading } from "@/components/transactions/transactions-loading";
import { TransactionError } from "@/lib/transactions/errors";
import type {
  TransactionDetailView,
  TransactionListView,
  TransactionSummaryView,
} from "@/lib/transactions/view-types";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  listTransactions: vi.fn(),
  getTransactionDetail: vi.fn(),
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

vi.mock("@/lib/transactions/service", () => ({
  listTransactions: mocks.listTransactions,
  getTransactionDetail: mocks.getTransactionDetail,
}));

import { TransactionsContent } from "@/app/transactions/page";

const session = {
  user: { id: "u1", firstName: "Ada", name: "Ada Lovelace" },
};

const transactionId = "11111111-1111-4111-8111-111111111111";
const feeId = "22222222-2222-4222-8222-222222222222";
const pendingId = "33333333-3333-4333-8333-333333333333";
const executionId = "44444444-4444-4444-8444-444444444444";
const originalId = "55555555-5555-4555-8555-555555555555";
const reversingId = "66666666-6666-4666-8666-666666666666";
const laterReversalId = "77777777-7777-4777-8777-777777777777";

function summary(
  overrides: Partial<TransactionSummaryView> = {},
): TransactionSummaryView {
  return {
    id: transactionId,
    reference: "ltx:ben-1",
    type: "beneficiary_transfer",
    status: "succeeded",
    statusReason: null,
    statusMessage: null,
    amountMinor: 200_000,
    currency: "NGN",
    description: "Transfer to Landlord",
    createdAt: "2026-12-03T10:00:00.000Z",
    postedAt: "2026-12-03T10:00:00.000Z",
    completedAt: "2026-12-03T10:00:05.000Z",
    reversedAt: null,
    source: {
      kind: "salary_account",
      id: "acct-1",
      name: "Salary account",
      accountName: "Ledger Reader",
      bankCode: "035",
      bankName: "Wema Bank",
      accountNumberMasked: "••••••5678",
    },
    destination: {
      kind: "beneficiary",
      id: "ben-1",
      name: "Landlord",
      accountName: "ADA OBI",
      bankCode: "058",
      bankName: "Guaranty Trust Bank",
      accountNumberMasked: "••••••6789",
    },
    category: "rent",
    walletId: null,
    beneficiaryId: "ben-1",
    provider: "hepaid",
    providerReference: "trf:provider-1",
    feeMinor: 500,
    feeBearer: "Organization",
    reversesTransactionId: null,
    receiptAvailable: true,
    relatedSplitRule: {
      id: "rule-1",
      name: "Rent rule",
      destinationType: "beneficiary",
    },
    relatedSplitExecution: {
      id: executionId,
      reference: "split:auto:1",
      trigger: "automatic",
      status: "successful",
    },
    ...overrides,
  };
}

function pendingSalary(): TransactionSummaryView {
  return summary({
    id: pendingId,
    reference: "ltx:salary-pending",
    type: "salary_received",
    status: "pending",
    statusReason: null,
    statusMessage:
      "This transaction is waiting to be processed. We will update the status when it is confirmed.",
    amountMinor: 50_000,
    description: null,
    postedAt: null,
    completedAt: null,
    source: {
      kind: "bank_account",
      id: null,
      name: "BOLA ADE",
      accountName: "BOLA ADE",
      bankCode: "057",
      bankName: "Zenith Bank",
      accountNumberMasked: "••••••••••89",
    },
    destination: {
      kind: "salary_account",
      id: "acct-1",
      name: "Salary account",
      accountName: "Ledger Reader",
      bankCode: "035",
      bankName: "Wema Bank",
      accountNumberMasked: "••••••5678",
    },
    category: null,
    beneficiaryId: null,
    provider: null,
    providerReference: null,
    feeMinor: 0,
    feeBearer: null,
    receiptAvailable: false,
    relatedSplitRule: null,
    relatedSplitExecution: null,
  });
}

function feeTransaction(): TransactionSummaryView {
  return summary({
    id: feeId,
    reference: "ltx:trf-fee:1",
    type: "fee",
    status: "succeeded",
    description: "Provider fee for transfer to Landlord",
    amountMinor: 500,
    source: {
      kind: "platform",
      id: null,
      name: "PaySplit platform",
      accountName: null,
      bankCode: null,
      bankName: null,
      accountNumberMasked: null,
    },
    destination: {
      kind: "external",
      id: null,
      name: "External account",
      accountName: null,
      bankCode: null,
      bankName: null,
      accountNumberMasked: null,
    },
    category: null,
    beneficiaryId: null,
    provider: null,
    providerReference: null,
    feeMinor: 500,
    feeBearer: "customer",
    receiptAvailable: false,
    relatedSplitRule: null,
    relatedSplitExecution: null,
  });
}

function listView(
  overrides: Partial<TransactionListView> = {},
): TransactionListView {
  return {
    transactions: [summary(), pendingSalary()],
    pagination: {
      limit: 20,
      offset: 0,
      total: 2,
      hasMore: false,
    },
    ...overrides,
  };
}

function detail(
  overrides: Partial<TransactionDetailView> = {},
): TransactionDetailView {
  return {
    ...summary(),
    reversesTransaction: null,
    reversedByTransaction: null,
    ...overrides,
  };
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.listTransactions.mockReset();
  mocks.getTransactionDetail.mockReset();
  mocks.redirect.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("transactions list page", () => {
  it("renders transactions with filters, detail and receipt links, and statement downloads", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listTransactions.mockResolvedValue(listView());

    render(
      await TransactionsContent({
        searchParams: Promise.resolve({
          from: "2026-12-01",
          to: "2026-12-05",
        }),
      }),
    );

    expect(mocks.listTransactions).toHaveBeenCalledWith("u1", {
      limit: 20,
      offset: 0,
      type: "all",
      status: "all",
      search: undefined,
      from: "2026-12-01",
      to: "2026-12-05",
    });
    expect(
      screen.getByRole("heading", { name: "Transaction history" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Download statement" })
        .getAttribute("href"),
    ).toBe("#statement-download");
    expect(screen.getByText("Showing 1 to 2 of 2 transactions")).toBeTruthy();
    expect(screen.getByText("Page 1 of 1")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Previous" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen.getByRole("button", { name: "Next" }).hasAttribute("disabled"),
    ).toBe(true);

    const search = screen.getByLabelText("Search") as HTMLInputElement;
    expect(search.value).toBe("");
    expect(search.getAttribute("name")).toBe("search");
    expect(
      (screen.getByLabelText("Type") as HTMLSelectElement).value,
    ).toBe("all");
    expect(
      (screen.getByLabelText("Status") as HTMLSelectElement).value,
    ).toBe("all");
    expect(
      (screen.getByLabelText("From") as HTMLInputElement).value,
    ).toBe("2026-12-01");
    expect((screen.getByLabelText("To") as HTMLInputElement).value).toBe(
      "2026-12-05",
    );

    expect(screen.getByText("-₦2,000.00")).toBeTruthy();
    expect(screen.getByText("Ref ltx:ben-1")).toBeTruthy();
    expect(screen.getByText("From Salary account to Landlord")).toBeTruthy();
    expect(screen.getByText("Rule: Rent rule")).toBeTruthy();
    expect(screen.getByText("Fee ₦5.00")).toBeTruthy();
    expect(screen.getByText("Ref ltx:salary-pending")).toBeTruthy();
    expect(
      screen.getByText(
        "This transaction is waiting to be processed. We will update the status when it is confirmed.",
      ),
    ).toBeTruthy();

    expect(
      screen
        .getByRole("link", {
          name: /View details for Beneficiary transfer/,
        })
        .getAttribute("href"),
    ).toBe(
      `/transactions?from=2026-12-01&to=2026-12-05&transaction=${transactionId}`,
    );
    expect(
      screen
        .getByRole("link", {
          name: /Open receipt for Beneficiary transfer/,
        })
        .getAttribute("href"),
    ).toBe(
      `/transactions?from=2026-12-01&to=2026-12-05&transaction=${transactionId}&receipt=1`,
    );
    expect(
      screen.queryByRole("link", {
        name: /Open receipt for Salary received/,
      }),
    ).toBeNull();

    const csvLink = screen.getByRole("link", { name: "Download CSV" });
    expect(csvLink.getAttribute("href")).toBe(
      "/api/v1/statements?from=2026-12-01&to=2026-12-05&format=csv",
    );
    expect(csvLink.hasAttribute("download")).toBe(true);
    const pdfLink = screen.getByRole("link", { name: "Download PDF" });
    expect(pdfLink.getAttribute("href")).toBe(
      "/api/v1/statements?from=2026-12-01&to=2026-12-05&format=pdf",
    );
    expect(pdfLink.hasAttribute("download")).toBe(true);
  });

  it("passes filters and offset to the service and preserves them in links", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listTransactions.mockResolvedValue(
      listView({
        transactions: [feeTransaction()],
        pagination: { limit: 20, offset: 20, total: 45, hasMore: true },
      }),
    );

    render(
      await TransactionsContent({
        searchParams: Promise.resolve({
          type: "fee",
          status: "succeeded",
          search: " fee ",
          from: "2026-12-01",
          to: "2026-12-31",
          offset: "20",
        }),
      }),
    );

    expect(mocks.listTransactions).toHaveBeenCalledWith("u1", {
      limit: 20,
      offset: 20,
      type: "fee",
      status: "succeeded",
      search: "fee",
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(screen.getByText("Showing 21 to 21 of 45 transactions")).toBeTruthy();
    expect(screen.getByText("Page 2 of 3")).toBeTruthy();

    expect((screen.getByLabelText("Search") as HTMLInputElement).value).toBe(
      "fee",
    );
    expect((screen.getByLabelText("Type") as HTMLSelectElement).value).toBe(
      "fee",
    );
    expect((screen.getByLabelText("Status") as HTMLSelectElement).value).toBe(
      "succeeded",
    );

    const clearLinks = screen.getAllByRole("link", { name: "Clear filters" });
    expect(clearLinks.length).toBeGreaterThanOrEqual(1);
    for (const link of clearLinks) {
      expect(link.getAttribute("href")).toBe("/transactions");
    }

    expect(
      screen.getByRole("link", { name: "Previous" }).getAttribute("href"),
    ).toBe(
      "/transactions?type=fee&status=succeeded&search=fee&from=2026-12-01&to=2026-12-31",
    );
    expect(
      screen.getByRole("link", { name: "Next" }).getAttribute("href"),
    ).toBe(
      "/transactions?type=fee&status=succeeded&search=fee&from=2026-12-01&to=2026-12-31&offset=40",
    );
    expect(
      screen
        .getByRole("link", { name: /View details for Fee/ })
        .getAttribute("href"),
    ).toBe(
      `/transactions?type=fee&status=succeeded&search=fee&from=2026-12-01&to=2026-12-31&offset=20&transaction=${feeId}`,
    );
    expect(
      screen.queryByRole("link", { name: /Open receipt for Fee/ }),
    ).toBeNull();
  });

  it("normalizes invalid filters, dates and offsets", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listTransactions.mockResolvedValue(listView());

    render(
      await TransactionsContent({
        searchParams: Promise.resolve({
          type: "unknown",
          status: "invalid",
          search: "   ",
          from: "2026-12-31",
          to: "2026-01-01",
          offset: "-4",
        }),
      }),
    );

    expect(mocks.listTransactions).toHaveBeenCalledWith("u1", {
      limit: 20,
      offset: 0,
      type: "all",
      status: "all",
      search: undefined,
      from: undefined,
      to: undefined,
    });
    expect((screen.getByLabelText("From") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("To") as HTMLInputElement).value).toBe("");
  });

  it("shows an honest empty state with a dashboard action", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listTransactions.mockResolvedValue(
      listView({
        transactions: [],
        pagination: { limit: 20, offset: 0, total: 0, hasMore: false },
      }),
    );

    render(await TransactionsContent());

    expect(
      screen.getByRole("heading", { name: "No transactions yet" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Go to dashboard" }).getAttribute("href"),
    ).toBe("/dashboard");
    expect(screen.getByText("No transactions found")).toBeTruthy();
    expect(
      screen.queryByRole("navigation", { name: "Transaction pages" }),
    ).toBeNull();
  });

  it("shows a filtered empty state with clear filters actions", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listTransactions.mockResolvedValue(
      listView({
        transactions: [],
        pagination: { limit: 20, offset: 0, total: 0, hasMore: false },
      }),
    );

    render(
      await TransactionsContent({
        searchParams: Promise.resolve({ type: "fee", search: "nothing" }),
      }),
    );

    expect(
      screen.getByRole("heading", {
        name: "No transactions match these filters",
      }),
    ).toBeTruthy();
    const clearLinks = screen.getAllByRole("link", { name: "Clear filters" });
    expect(clearLinks.length).toBeGreaterThanOrEqual(1);
    for (const link of clearLinks) {
      expect(link.getAttribute("href")).toBe("/transactions");
    }
  });

  it("shows an out-of-range page state when the offset is past the end", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.listTransactions.mockResolvedValue(
      listView({
        transactions: [],
        pagination: { limit: 20, offset: 40, total: 5, hasMore: false },
      }),
    );

    render(
      await TransactionsContent({
        searchParams: Promise.resolve({ offset: "40" }),
      }),
    );

    expect(
      screen.getByRole("heading", { name: "No transactions on this page" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Back to latest transactions" })
        .getAttribute("href"),
    ).toBe("/transactions");
    expect(screen.getByText("Showing 0 of 5 transactions")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Previous" }).getAttribute("href"),
    ).toBe("/transactions?offset=20");
    expect(
      screen.getByRole("button", { name: "Next" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("redirects signed-out users to sign in with their return path", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(TransactionsContent()).rejects.toThrow(
      "NEXT_REDIRECT:/sign-in?next=%2Ftransactions",
    );
    await expect(
      TransactionsContent({
        searchParams: Promise.resolve({ type: "fee" }),
      }),
    ).rejects.toThrow(
      "NEXT_REDIRECT:/sign-in?next=%2Ftransactions%3Ftype%3Dfee",
    );
    expect(mocks.listTransactions).not.toHaveBeenCalled();
    expect(mocks.getTransactionDetail).not.toHaveBeenCalled();
  });
});

describe("transaction detail page", () => {
  it("renders the full ledger record, parties, split links and receipt", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getTransactionDetail.mockResolvedValue(detail());

    render(
      await TransactionsContent({
        searchParams: Promise.resolve({
          transaction: transactionId,
          type: "beneficiary_transfer",
          offset: "20",
        }),
      }),
    );

    expect(mocks.getTransactionDetail).toHaveBeenCalledWith("u1", transactionId);
    expect(mocks.listTransactions).not.toHaveBeenCalled();
    expect(
      screen
        .getByRole("link", { name: "All transactions" })
        .getAttribute("href"),
    ).toBe("/transactions?type=beneficiary_transfer&offset=20");
    expect(
      screen.getByRole("heading", { name: "Beneficiary transfer", level: 1 }),
    ).toBeTruthy();
    expect(screen.getAllByText("Completed").length).toBeGreaterThan(0);
    expect(screen.getByText("-₦2,000.00")).toBeTruthy();
    expect(screen.getByText("Transfer to Landlord")).toBeTruthy();
    expect(screen.getByText("Ref ltx:ben-1")).toBeTruthy();

    const details = screen.getByRole("region", {
      name: "Transaction details",
    });
    expect(within(details).getByText("ltx:ben-1")).toBeTruthy();
    expect(within(details).getByText("rent")).toBeTruthy();
    expect(within(details).getByText("hepaid")).toBeTruthy();
    expect(within(details).getByText("trf:provider-1")).toBeTruthy();
    expect(
      within(details).getByText("₦5.00 · Paid by PaySplit"),
    ).toBeTruthy();
    expect(within(details).getByText("Salary account")).toBeTruthy();
    expect(
      within(details).getByText("Account name: Ledger Reader"),
    ).toBeTruthy();
    expect(within(details).getByText("Wema Bank · Code 035")).toBeTruthy();
    expect(within(details).getByText("••••••5678")).toBeTruthy();
    expect(within(details).getByText("Landlord")).toBeTruthy();
    expect(within(details).getByText("Beneficiary")).toBeTruthy();
    expect(within(details).getByText("Account name: ADA OBI")).toBeTruthy();
    expect(
      within(details).getByText("Guaranty Trust Bank · Code 058"),
    ).toBeTruthy();
    expect(within(details).getByText("••••••6789")).toBeTruthy();

    const split = screen.getByRole("region", { name: "Related split" });
    expect(within(split).getByText("Rent rule")).toBeTruthy();
    expect(within(split).getByText("Beneficiary destination")).toBeTruthy();
    expect(within(split).getByText("Completed")).toBeTruthy();
    expect(within(split).getByText("Automatic")).toBeTruthy();
    expect(within(split).getByText("Ref split:auto:1")).toBeTruthy();
    expect(
      within(split)
        .getByRole("link", { name: "View split execution" })
        .getAttribute("href"),
    ).toBe(`/split/history/${executionId}`);

    const receipt = screen.getByRole("region", { name: "Receipt" });
    const receiptLink = within(receipt).getByRole("link", {
      name: "Download receipt",
    });
    expect(receiptLink.getAttribute("href")).toBe(
      `/api/v1/transactions/${transactionId}/receipt`,
    );
    expect(receiptLink.hasAttribute("download")).toBe(true);
    expect(
      within(receipt).queryByText(/starts automatically|start automatically/),
    ).toBeNull();
  });

  it("starts the receipt download once when the receipt query flag is set", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getTransactionDetail.mockResolvedValue(detail());
    let clickedHref: string | null = null;
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        clickedHref = this.getAttribute("href");
      });

    render(
      await TransactionsContent({
        searchParams: Promise.resolve({
          transaction: transactionId,
          receipt: "1",
        }),
      }),
    );

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(clickedHref).toBe(`/api/v1/transactions/${transactionId}/receipt`);
    expect(
      screen.getByText(/Your receipt download should start automatically/),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Download receipt" })
        .getAttribute("href"),
    ).toBe(`/api/v1/transactions/${transactionId}/receipt`);
  });

  it("shows failed status messaging and does not offer an unavailable receipt", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getTransactionDetail.mockResolvedValue(
      detail({
        id: feeId,
        reference: "ltx:ben-failed",
        status: "failed",
        statusReason: "provider_failed",
        statusMessage:
          "The provider could not complete this transaction. Check the destination details before trying again.",
        receiptAvailable: false,
      }),
    );

    render(
      await TransactionsContent({
        searchParams: Promise.resolve({ transaction: feeId }),
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Beneficiary transfer", level: 1 }),
    ).toBeTruthy();
    expect(
      screen.getByText("This transaction did not complete"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "The provider could not complete this transaction. Check the destination details before trying again.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Reason: Provider could not complete this transaction",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("link", { name: "Download receipt" }),
    ).toBeNull();
    expect(
      screen.getByText(
        "This transaction is failed. A receipt becomes available after it completes.",
      ),
    ).toBeTruthy();
  });

  it("renders reversal links and reversed messaging", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getTransactionDetail.mockResolvedValue(
      detail({
        id: reversingId,
        reference: "ltx:rev-1",
        type: "reversal",
        status: "reversed",
        statusReason: "provider_reversed",
        statusMessage:
          "This transaction was reversed. The original record stays visible for traceability.",
        description: "Reversal of beneficiary transfer",
        receiptAvailable: false,
        reversesTransaction: {
          id: originalId,
          reference: "ltx:ben-1",
          type: "beneficiary_transfer",
          status: "reversed",
        },
        reversedByTransaction: {
          id: laterReversalId,
          reference: "ltx:rev-2",
          createdAt: "2026-12-04T10:00:00.000Z",
        },
      }),
    );

    render(
      await TransactionsContent({
        searchParams: Promise.resolve({ transaction: reversingId }),
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Reversal", level: 1 }),
    ).toBeTruthy();
    expect(
      screen.getAllByText("This transaction was reversed").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText("Reason: Reversed by the provider"),
    ).toBeTruthy();
    const reversals = screen.getByRole("region", {
      name: "Reversal links",
    });
    expect(
      within(reversals)
        .getByRole("link", { name: "View original transaction" })
        .getAttribute("href"),
    ).toBe(`/transactions?transaction=${originalId}`);
    expect(
      within(reversals)
        .getByRole("link", { name: "View reversing transaction" })
        .getAttribute("href"),
    ).toBe(`/transactions?transaction=${laterReversalId}`);
    expect(
      screen.queryByRole("link", { name: "Download receipt" }),
    ).toBeNull();
  });

  it("renders not found for an invalid transaction id without querying the service", async () => {
    mocks.getSession.mockResolvedValue(session);

    render(
      await TransactionsContent({
        searchParams: Promise.resolve({ transaction: "not-a-uuid" }),
      }),
    );

    expect(mocks.getTransactionDetail).not.toHaveBeenCalled();
    expect(mocks.listTransactions).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "Transaction not found" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Back to transactions" })
        .getAttribute("href"),
    ).toBe("/transactions");
  });

  it("renders not found when the transaction is missing or belongs to another user", async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.getTransactionDetail.mockRejectedValue(
      new TransactionError(404, "TRANSACTION_NOT_FOUND", "Transaction not found."),
    );

    render(
      await TransactionsContent({
        searchParams: Promise.resolve({
          transaction: transactionId,
          type: "fee",
        }),
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Transaction not found" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Back to transactions" })
        .getAttribute("href"),
    ).toBe("/transactions?type=fee");
  });

  it("shows skeleton loading states with assistive status text", () => {
    render(<TransactionsLoading variant="detail" />);
    expect(
      document.querySelector('[aria-busy="true"]'),
    ).not.toBeNull();
    expect(screen.getByText("Loading transaction details...")).toBeTruthy();
  });
});

describe("statement download controls", () => {
  it("validates the date range and builds CSV and PDF statement links", () => {
    render(
      <StatementDownloadCard
        defaultFrom="2026-12-01"
        defaultTo="2026-12-05"
      />,
    );

    const from = screen.getByLabelText("Statement from") as HTMLInputElement;
    const to = screen.getByLabelText("Statement to") as HTMLInputElement;
    expect(from.value).toBe("2026-12-01");
    expect(to.value).toBe("2026-12-05");
    expect(
      screen.getByRole("link", { name: "Download CSV" }).getAttribute("href"),
    ).toBe("/api/v1/statements?from=2026-12-01&to=2026-12-05&format=csv");
    expect(
      screen.getByRole("link", { name: "Download PDF" }).getAttribute("href"),
    ).toBe("/api/v1/statements?from=2026-12-01&to=2026-12-05&format=pdf");

    fireEvent.change(to, { target: { value: "2026-11-30" } });
    expect(
      screen.getByText("End date must be on or after start date."),
    ).toBeTruthy();
    expect(to.getAttribute("aria-invalid")).toBe("true");
    expect(
      screen.getByText("Fix the statement dates before downloading."),
    ).toBeTruthy();
    expect(
      screen.queryByRole("link", { name: "Download CSV" }),
    ).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Download CSV" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen
        .getByRole("button", { name: "Download PDF" })
        .hasAttribute("disabled"),
    ).toBe(true);

    fireEvent.change(to, { target: { value: "2027-12-31" } });
    expect(
      screen.getByText("Choose a date range of up to 366 days."),
    ).toBeTruthy();

    fireEvent.change(from, { target: { value: "2026-12-02" } });
    fireEvent.change(to, { target: { value: "2026-12-04" } });
    expect(
      screen.getByRole("link", { name: "Download CSV" }).getAttribute("href"),
    ).toBe("/api/v1/statements?from=2026-12-02&to=2026-12-04&format=csv");
    expect(
      screen.getByRole("link", { name: "Download PDF" }).getAttribute("href"),
    ).toBe("/api/v1/statements?from=2026-12-02&to=2026-12-04&format=pdf");
    expect(
      screen.queryByText("Fix the statement dates before downloading."),
    ).toBeNull();

    fireEvent.change(from, { target: { value: "" } });
    expect(screen.getByText("Choose a start date.")).toBeTruthy();
    expect(
      screen.queryByRole("link", { name: "Download CSV" }),
    ).toBeNull();
  });
});
