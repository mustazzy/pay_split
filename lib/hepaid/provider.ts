import "server-only";
import { getHePaidClient, type HePaidClient } from "./client";
import {
  createHePaidVirtualAccount,
  getHePaidVirtualAccount,
  type HePaidCreateVirtualAccountInput,
  type HePaidVirtualAccount,
} from "./virtual-accounts";
import {
  listHePaidVirtualAccountTransactions,
  verifyHePaidTransaction,
  type HePaidListTransactionsOptions,
  type HePaidTransaction,
  type HePaidTransactionPage,
} from "./transactions";
import {
  createHePaidTransfer,
  getHePaidTransfer,
  listHePaidBanks,
  listHePaidTransfers,
  resolveHePaidBankAccount,
  type HePaidBank,
  type HePaidCreateTransferInput,
  type HePaidListTransfersOptions,
  type HePaidResolveBankAccountInput,
  type HePaidResolvedBankAccount,
  type HePaidTransfer,
  type HePaidTransferPage,
} from "./transfers";

/**
 * Server-only HePaid operations used by PaySplit services. Kept behind an
 * interface so tests can inject a deterministic stub without touching fetch.
 */
export interface HePaidProvider {
  createVirtualAccount(
    input: HePaidCreateVirtualAccountInput,
    idempotencyKey: string,
  ): Promise<HePaidVirtualAccount>;
  getVirtualAccount(reference: string): Promise<HePaidVirtualAccount>;
  listVirtualAccountTransactions(
    reference: string,
    options?: HePaidListTransactionsOptions,
  ): Promise<HePaidTransactionPage>;
  verifyTransaction(
    reference: string,
    idempotencyKey: string,
  ): Promise<HePaidTransaction>;
  listBanks(currency?: string): Promise<HePaidBank[]>;
  resolveBankAccount(
    input: HePaidResolveBankAccountInput,
  ): Promise<HePaidResolvedBankAccount>;
  createTransfer(
    input: HePaidCreateTransferInput,
    idempotencyKey: string,
  ): Promise<HePaidTransfer>;
  getTransfer(reference: string): Promise<HePaidTransfer>;
  listTransfers(options?: HePaidListTransfersOptions): Promise<HePaidTransferPage>;
}

export function createHePaidProvider(client: HePaidClient): HePaidProvider {
  return {
    createVirtualAccount: (input, idempotencyKey) =>
      createHePaidVirtualAccount(client, input, idempotencyKey),
    getVirtualAccount: (reference) => getHePaidVirtualAccount(client, reference),
    listVirtualAccountTransactions: (reference, options) =>
      listHePaidVirtualAccountTransactions(client, reference, options),
    verifyTransaction: (reference, idempotencyKey) =>
      verifyHePaidTransaction(client, reference, idempotencyKey),
    listBanks: (currency) => listHePaidBanks(client, currency),
    resolveBankAccount: (input) => resolveHePaidBankAccount(client, input),
    createTransfer: (input, idempotencyKey) =>
      createHePaidTransfer(client, input, idempotencyKey),
    getTransfer: (reference) => getHePaidTransfer(client, reference),
    listTransfers: (options) => listHePaidTransfers(client, options),
  };
}

let overrideProvider: HePaidProvider | null = null;
let defaultProvider: HePaidProvider | null = null;

/** Test seam: swap the HePaid provider. Pass null to restore the real client. */
export function setHePaidProvider(provider: HePaidProvider | null): void {
  overrideProvider = provider;
}

export function getHePaidProvider(): HePaidProvider {
  if (overrideProvider) return overrideProvider;
  if (!defaultProvider) {
    defaultProvider = createHePaidProvider(getHePaidClient());
  }
  return defaultProvider;
}
