import { randomUUID } from "node:crypto";
import { HePaidError } from "@/lib/hepaid/errors";
import type { HePaidProvider } from "@/lib/hepaid/provider";
import type {
  HePaidListTransactionsOptions,
  HePaidTransaction,
  HePaidTransactionPage,
} from "@/lib/hepaid/transactions";
import type {
  HePaidBank,
  HePaidCreateTransferInput,
  HePaidListTransfersOptions,
  HePaidResolveBankAccountInput,
  HePaidResolvedBankAccount,
  HePaidTransfer,
  HePaidTransferPage,
} from "@/lib/hepaid/transfers";
import type {
  HePaidCreateVirtualAccountInput,
  HePaidVirtualAccount,
} from "@/lib/hepaid/virtual-accounts";

export interface StubProviderOverrides {
  createVirtualAccount?: HePaidProvider["createVirtualAccount"];
  getVirtualAccount?: HePaidProvider["getVirtualAccount"];
  listVirtualAccountTransactions?: HePaidProvider["listVirtualAccountTransactions"];
  verifyTransaction?: HePaidProvider["verifyTransaction"];
  listBanks?: HePaidProvider["listBanks"];
  resolveBankAccount?: HePaidProvider["resolveBankAccount"];
  createTransfer?: HePaidProvider["createTransfer"];
  getTransfer?: HePaidProvider["getTransfer"];
  listTransfers?: HePaidProvider["listTransfers"];
}

export interface StubHePaidProvider {
  provider: HePaidProvider;
  calls: {
    createVirtualAccount: Array<{
      input: HePaidCreateVirtualAccountInput;
      idempotencyKey: string;
    }>;
    getVirtualAccount: string[];
    listVirtualAccountTransactions: Array<{
      reference: string;
      options?: HePaidListTransactionsOptions;
    }>;
    verifyTransaction: Array<{
      reference: string;
      idempotencyKey: string;
    }>;
    listBanks: string[];
    resolveBankAccount: HePaidResolveBankAccountInput[];
    createTransfer: Array<{
      input: HePaidCreateTransferInput;
      idempotencyKey: string;
    }>;
    getTransfer: string[];
    listTransfers: HePaidListTransfersOptions[];
  };
  accounts: Map<string, HePaidVirtualAccount>;
  transactions: Map<string, HePaidTransaction>;
  transfers: Map<string, HePaidTransfer>;
  addTransaction(
    accountReference: string,
    transaction: HePaidTransaction,
  ): void;
  updateTransaction(
    reference: string,
    patch: Partial<HePaidTransaction>,
  ): HePaidTransaction;
  addTransfer(transfer: HePaidTransfer): void;
  updateTransfer(
    reference: string,
    patch: Partial<HePaidTransfer>,
  ): HePaidTransfer;
}

function notFound(): HePaidError {
  return new HePaidError("not_found", "HePaid resource not found.", {
    status: 404,
  });
}

export function activeVirtualAccount(
  input: Pick<
    HePaidCreateVirtualAccountInput,
    "reference" | "accountName" | "customer"
  >,
  overrides: Partial<HePaidVirtualAccount> = {},
): HePaidVirtualAccount {
  const accountName =
    input.accountName ?? input.customer.name ?? "PaySplit user";
  return {
    id: `va-${randomUUID()}`,
    reference: input.reference,
    mode: "Test",
    status: "Active",
    currency: "NGN",
    accountName,
    accounts: [
      {
        bankCode: "50515",
        bankName: "Moniepoint Microfinance Bank",
        accountNumber: "6254727989",
        accountName,
      },
    ],
    identityType: "Bvn",
    gateway: "monnify",
    metadata: null,
    failureReason: null,
    productId: "product-stub",
    organizationId: "org-stub",
    createdAt: "2026-11-01T15:00:00+00:00",
    deallocatedAt: null,
    ...overrides,
  };
}

export function pendingTransferDto(
  input: HePaidCreateTransferInput,
  overrides: Partial<HePaidTransfer> = {},
): HePaidTransfer {
  return {
    id: `trf-${randomUUID()}`,
    reference: input.reference,
    batchReference: null,
    sourceWallet: null,
    mode: "Test",
    status: "Pending",
    amount: input.amount,
    currency: input.currency,
    fee: 0,
    recipient: {
      bankCode: input.recipient.bankCode,
      bankName: input.recipient.bankName ?? null,
      accountNumber: input.recipient.accountNumber,
      accountName: input.recipient.accountName,
    },
    narration: input.narration,
    metadata: input.metadata ?? null,
    gateway: "monnify",
    failureReason: null,
    productId: "product-stub",
    organizationId: "org-stub",
    createdAt: "2026-11-01T15:31:35+00:00",
    completedAt: null,
    ...overrides,
  };
}

/**
 * In-memory HePaid provider used by the Phase 3 acceptance tests. Every method
 * records its calls, stores responses so get/list/verify read back what was
 * written, and allows individual operations to be overridden to simulate
 * pending/failed/timeout provider behaviour.
 */
export function createStubHePaidProvider(
  overrides: StubProviderOverrides = {},
): StubHePaidProvider {
  const calls: StubHePaidProvider["calls"] = {
    createVirtualAccount: [],
    getVirtualAccount: [],
    listVirtualAccountTransactions: [],
    verifyTransaction: [],
    listBanks: [],
    resolveBankAccount: [],
    createTransfer: [],
    getTransfer: [],
    listTransfers: [],
  };
  const accounts = new Map<string, HePaidVirtualAccount>();
  const accountsByIdempotencyKey = new Map<string, HePaidVirtualAccount>();
  const accountTransactions = new Map<string, HePaidTransaction[]>();
  const transactions = new Map<string, HePaidTransaction>();
  const transfers = new Map<string, HePaidTransfer>();
  const transfersByIdempotencyKey = new Map<string, HePaidTransfer>();

  const findTransaction = (reference: string) => {
    const direct = transactions.get(reference);
    if (direct) return direct;
    return [...transactions.values()].find((item) => item.id === reference);
  };
  const findTransfer = (reference: string) => {
    const direct = transfers.get(reference);
    if (direct) return direct;
    return [...transfers.values()].find((item) => item.id === reference);
  };

  const defaultCreateVirtualAccount: HePaidProvider["createVirtualAccount"] =
    async (input, idempotencyKey) => {
      const replayed = accountsByIdempotencyKey.get(idempotencyKey);
      if (replayed) return replayed;
      const account = activeVirtualAccount(input);
      accounts.set(account.reference, account);
      accountsByIdempotencyKey.set(idempotencyKey, account);
      accountTransactions.set(account.reference, []);
      return account;
    };

  const defaultGetVirtualAccount: HePaidProvider["getVirtualAccount"] =
    async (reference) => {
      const account = accounts.get(reference);
      if (!account) throw notFound();
      return account;
    };

  const defaultListTransactions: HePaidProvider["listVirtualAccountTransactions"] =
    async (reference, options) => {
      if (!accounts.has(reference)) throw notFound();
      const items = accountTransactions.get(reference) ?? [];
      const page = options?.page ?? 1;
      const pageSize = options?.pageSize ?? 50;
      const start = (page - 1) * pageSize;
      return {
        items: items.slice(start, start + pageSize),
        page,
        pageSize,
        totalCount: items.length,
      };
    };

  const defaultVerifyTransaction: HePaidProvider["verifyTransaction"] =
    async (reference) => {
      const transaction = findTransaction(reference);
      if (!transaction) throw notFound();
      return transaction;
    };

  const defaultListBanks: HePaidProvider["listBanks"] = async () => [
    {
      code: "058",
      name: "Guaranty Trust Bank",
      logoUrl: null,
    },
    {
      code: "035",
      name: "Wema Bank",
      logoUrl: null,
    },
  ];

  const defaultResolveBankAccount: HePaidProvider["resolveBankAccount"] =
    async (input) => ({
      bankCode: input.bankCode,
      accountNumber: input.accountNumber,
      accountName: "ADA OBI",
      bankName: input.bankCode === "058" ? "Guaranty Trust Bank" : "Wema Bank",
    });

  const defaultCreateTransfer: HePaidProvider["createTransfer"] = async (
    input,
    idempotencyKey,
  ) => {
    const replayed = transfersByIdempotencyKey.get(idempotencyKey);
    if (replayed) return replayed;
    const transfer = pendingTransferDto(input);
    transfers.set(transfer.reference, transfer);
    transfersByIdempotencyKey.set(idempotencyKey, transfer);
    return transfer;
  };

  const defaultGetTransfer: HePaidProvider["getTransfer"] = async (
    reference,
  ) => {
    const transfer = findTransfer(reference);
    if (!transfer) throw notFound();
    return transfer;
  };

  const defaultListTransfers: HePaidProvider["listTransfers"] = async (
    options = {},
  ) => {
    const page = options.page ?? 1;
    const pageSize = options.pageSize ?? 25;
    const matching = [...transfers.values()].filter(
      (transfer) => !options.status || transfer.status === options.status,
    );
    const start = (page - 1) * pageSize;
    return {
      items: matching.slice(start, start + pageSize),
      page,
      pageSize,
      totalCount: matching.length,
    };
  };

  const provider: HePaidProvider = {
    async createVirtualAccount(input, idempotencyKey) {
      calls.createVirtualAccount.push({ input, idempotencyKey });
      if (overrides.createVirtualAccount) {
        return overrides.createVirtualAccount(input, idempotencyKey);
      }
      return defaultCreateVirtualAccount(input, idempotencyKey);
    },
    async getVirtualAccount(reference) {
      calls.getVirtualAccount.push(reference);
      if (overrides.getVirtualAccount) {
        return overrides.getVirtualAccount(reference);
      }
      return defaultGetVirtualAccount(reference);
    },
    async listVirtualAccountTransactions(reference, options) {
      calls.listVirtualAccountTransactions.push({ reference, options });
      if (overrides.listVirtualAccountTransactions) {
        return overrides.listVirtualAccountTransactions(reference, options);
      }
      return defaultListTransactions(reference, options);
    },
    async verifyTransaction(reference, idempotencyKey) {
      calls.verifyTransaction.push({ reference, idempotencyKey });
      if (overrides.verifyTransaction) {
        return overrides.verifyTransaction(reference, idempotencyKey);
      }
      return defaultVerifyTransaction(reference, idempotencyKey);
    },
    async listBanks(currency) {
      calls.listBanks.push(currency ?? "NGN");
      if (overrides.listBanks) return overrides.listBanks(currency);
      return defaultListBanks(currency);
    },
    async resolveBankAccount(input) {
      calls.resolveBankAccount.push(input);
      if (overrides.resolveBankAccount) {
        return overrides.resolveBankAccount(input);
      }
      return defaultResolveBankAccount(input);
    },
    async createTransfer(input, idempotencyKey) {
      calls.createTransfer.push({ input, idempotencyKey });
      if (overrides.createTransfer) {
        return overrides.createTransfer(input, idempotencyKey);
      }
      return defaultCreateTransfer(input, idempotencyKey);
    },
    async getTransfer(reference) {
      calls.getTransfer.push(reference);
      if (overrides.getTransfer) return overrides.getTransfer(reference);
      return defaultGetTransfer(reference);
    },
    async listTransfers(options) {
      calls.listTransfers.push(options ?? {});
      if (overrides.listTransfers) return overrides.listTransfers(options);
      return defaultListTransfers(options);
    },
  };

  const stub: StubHePaidProvider = {
    provider,
    calls,
    accounts,
    transactions,
    transfers,
    addTransaction(accountReference, transaction) {
      transactions.set(transaction.reference, transaction);
      transactions.set(transaction.id, transaction);
      const list = accountTransactions.get(accountReference) ?? [];
      list.unshift(transaction);
      accountTransactions.set(accountReference, list);
    },
    updateTransaction(reference, patch) {
      const existing = findTransaction(reference);
      if (!existing) throw notFound();
      const updated = { ...existing, ...patch };
      transactions.set(existing.reference, updated);
      transactions.set(existing.id, updated);
      for (const [accountReference, list] of accountTransactions) {
        accountTransactions.set(
          accountReference,
          list.map((item) => (item.id === existing.id ? updated : item)),
        );
      }
      return updated;
    },
    addTransfer(transfer) {
      transfers.set(transfer.reference, transfer);
    },
    updateTransfer(reference, patch) {
      const existing = findTransfer(reference);
      if (!existing) throw notFound();
      const updated = { ...existing, ...patch };
      transfers.set(existing.reference, updated);
      return updated;
    },
  };

  return stub;
}

export type {
  HePaidBank,
  HePaidResolvedBankAccount,
  HePaidTransactionPage,
  HePaidTransferPage,
};
