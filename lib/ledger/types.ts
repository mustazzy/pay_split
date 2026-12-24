import type * as schema from "@/lib/db/schema";

export type LedgerAccountRow = typeof schema.ledgerAccounts.$inferSelect;
export type LedgerTransactionRow = typeof schema.ledgerTransactions.$inferSelect;
export type LedgerEntryRow = typeof schema.ledgerEntries.$inferSelect;

export type LedgerAccountType =
  (typeof schema.ledgerAccountTypeEnum.enumValues)[number];
export type LedgerNormalBalance =
  (typeof schema.ledgerNormalBalanceEnum.enumValues)[number];
export type LedgerOwnerType =
  (typeof schema.ledgerOwnerTypeEnum.enumValues)[number];
export type LedgerTransactionType =
  (typeof schema.ledgerTxTypeEnum.enumValues)[number];
export type LedgerTransactionStatus =
  (typeof schema.ledgerTxStatusEnum.enumValues)[number];
export type LedgerDirection =
  (typeof schema.ledgerDirectionEnum.enumValues)[number];

export interface LedgerEntryInput {
  accountId: string;
  direction: LedgerDirection;
  amountMinor: number;
}

export interface PostLedgerTransactionInput {
  reference: string;
  idempotencyKey?: string | null;
  type: Exclude<LedgerTransactionType, "reversal">;
  userId: string;
  amountMinor: number;
  currency?: string;
  description?: string | null;
  status?: Extract<LedgerTransactionStatus, "pending" | "processing" | "succeeded">;
  salaryPaymentId?: string | null;
  splitExecutionId?: string | null;
  splitAllocationId?: string | null;
  transferId?: string | null;
  metadata?: Record<string, unknown> | null;
  entries: LedgerEntryInput[];
}

export interface PostLedgerTransactionResult {
  transaction: LedgerTransactionRow;
  entries: LedgerEntryRow[];
  created: boolean;
}

export interface ReverseLedgerTransactionInput {
  transactionId?: string;
  originalReference?: string;
  reference?: string;
  description?: string | null;
  idempotencyKey?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface ReverseLedgerTransactionResult {
  original: LedgerTransactionRow;
  reversal: LedgerTransactionRow;
  entries: LedgerEntryRow[];
  created: boolean;
}
