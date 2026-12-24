import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {
  BeneficiaryProtectionError,
  normalizeAccountNumber,
  revealBeneficiaryAccountNumber,
} from "@/lib/beneficiaries/protection";
import { HePaidError } from "@/lib/hepaid/errors";
import {
  getHePaidProvider,
  type HePaidProvider,
} from "@/lib/hepaid/provider";
import type {
  HePaidBank,
  HePaidCreateTransferInput,
  HePaidResolvedBankAccount,
  HePaidTransfer,
  HePaidTransferStatus,
} from "@/lib/hepaid/transfers";
import { parseHePaidTransferWebhookEvent } from "@/lib/hepaid/webhook-events";
import { requireEligibleFinancialUser } from "@/lib/kyc/eligibility";
import {
  ensurePlatformAccounts,
  ensureUserSalaryAccount,
} from "@/lib/ledger/accounts";
import { getAvailableBalance } from "@/lib/ledger/balances";
import { postLedgerTransaction, reverseLedgerTransaction } from "@/lib/ledger/posting";
import { transitionLedgerTransaction } from "@/lib/ledger/transitions";
import type { LedgerEntryInput } from "@/lib/ledger/types";
import { notifyTransferStateChange } from "@/lib/notifications/service";
import { writeAuditLog } from "@/lib/security/audit";
import { maskAccountNumber, maskSensitiveText } from "@/lib/security/masking";
import { recomputeSplitExecutionStatus } from "@/lib/splits/status";
import { TransferError } from "./errors";

export type TransferRecord = typeof schema.transfers.$inferSelect;
export type BeneficiaryRecord = typeof schema.beneficiaries.$inferSelect;
export type SplitAllocationRecord = typeof schema.splitAllocations.$inferSelect;
export type SplitExecutionRecord = typeof schema.splitExecutions.$inferSelect;

type TransferStatus = TransferRecord["status"];
export type TransferTx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const PROVIDER = "hepaid";
const RETRYABLE_PROVIDER_CODES = new Set([
  "timeout",
  "network_error",
  "rate_limited",
  "internal_error",
  "gateway_unavailable",
  "idempotency_in_progress",
]);

const RESOLVE_BUSINESS_CODES = new Set([
  "invalid_recipient",
  "no_gateway_available",
  "validation_failed",
  "not_found",
]);

export interface TransferView {
  id: string;
  allocationId: string;
  beneficiaryId: string;
  provider: string;
  providerReference: string;
  status: TransferStatus;
  amountMinor: number;
  feeMinor: number;
  currency: string;
  failureReason: string | null;
  bankCode: string;
  accountNumberMasked: string;
  accountName: string | null;
  attemptCount: number;
  lastReconciledAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ResolvedBankAccountView {
  bankCode: string;
  bankName: string | null;
  accountName: string;
  accountNumberMasked: string;
}

export interface TransferServiceOptions {
  provider?: HePaidProvider;
  db?: Database;
}

export interface InitiateTransferOptions extends TransferServiceOptions {
  /** Optional ownership guard for API callers; mismatches look like 404. */
  userId?: string;
}

export interface InitiateTransferResult {
  transfer: TransferView;
  created: boolean;
  reconciled: boolean;
  retried: boolean;
}

export interface ReconcileTransferResult {
  transfer: TransferView;
  reconciled: boolean;
  retried: boolean;
  outcome:
    | "updated"
    | "retried"
    | "not_found"
    | "provider_unavailable"
    | "unchanged";
}

export interface ReconcileTransfersResult {
  scanned: number;
  updated: number;
  retried: number;
  notFound: number;
  unavailable: number;
  errors: number;
}

interface AllocationContext {
  allocation: SplitAllocationRecord;
  execution: SplitExecutionRecord;
}

interface CreateCallFlags {
  created: boolean;
  reconciled: boolean;
  retried: boolean;
}

interface ApplyStateInput {
  providerStatus: HePaidTransferStatus;
  providerTransferId?: string | null;
  feeMinor?: number;
  failureReason?: string | null;
  completedAt?: Date | null;
  source: "create" | "webhook" | "reconcile" | "rejection";
}

export function toTransferView(row: TransferRecord): TransferView {
  return {
    id: row.id,
    allocationId: row.allocationId,
    beneficiaryId: row.beneficiaryId,
    provider: row.provider,
    providerReference: row.providerReference,
    status: row.status,
    amountMinor: row.amountMinor,
    feeMinor: row.feeMinor,
    currency: row.currency,
    failureReason: row.failureReason,
    bankCode: row.bankCode,
    accountNumberMasked: row.accountNumberMasked,
    accountName: row.accountName,
    attemptCount: row.attemptCount,
    lastReconciledAt: row.lastReconciledAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isRetryableProviderError(error: HePaidError): boolean {
  return error.retryable || RETRYABLE_PROVIDER_CODES.has(error.code);
}

function normalizeCurrency(value: string | undefined): string {
  const currency = (value ?? "NGN").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new TransferError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { currency: "Enter a valid 3-letter currency code." },
    );
  }
  return currency;
}

function normalizeFailureReason(
  value: string | null | undefined,
  fallback: string,
): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return fallback;
  if (/^[a-z][a-z0-9_]{0,63}$/.test(raw)) return raw;
  const masked = maskSensitiveText(raw).replace(/\s+/g, " ").trim();
  if (!masked) return fallback;
  return masked.slice(0, 200);
}

function mapProviderError(error: HePaidError): TransferError {
  if (error.code === "not_configured") {
    return new TransferError(
      503,
      "TRANSFER_PROVIDER_UNAVAILABLE",
      "Transfers are temporarily unavailable. Please try again later.",
    );
  }
  if (isRetryableProviderError(error)) {
    return new TransferError(
      503,
      "TRANSFER_PROVIDER_UNAVAILABLE",
      "We couldn't reach the transfer provider. Please try again.",
      undefined,
      error.retryAfterSeconds ?? undefined,
    );
  }
  if (error.code === "invalid_request" || error.code === "validation_failed") {
    return new TransferError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
    );
  }
  if (error.code === "not_found") {
    return new TransferError(404, "NOT_FOUND", "Transfer not found.");
  }
  return new TransferError(
    502,
    "TRANSFER_PROVIDER_ERROR",
    "We couldn't complete this transfer right now. Please try again later.",
  );
}

function mapBankError(error: HePaidError): TransferError {
  if (error.code === "not_configured") {
    return new TransferError(
      503,
      "BANK_LIST_UNAVAILABLE",
      "The bank list is temporarily unavailable. Please try again later.",
    );
  }
  if (isRetryableProviderError(error)) {
    return new TransferError(
      503,
      "BANK_LIST_UNAVAILABLE",
      "We couldn't load the bank list. Please try again.",
      undefined,
      error.retryAfterSeconds ?? undefined,
    );
  }
  return new TransferError(
    502,
    "BANK_LIST_PROVIDER_ERROR",
    "We couldn't load the bank list right now. Please try again later.",
  );
}

function mapResolveError(error: HePaidError): TransferError {
  if (error.code === "not_configured") {
    return new TransferError(
      503,
      "ACCOUNT_RESOLUTION_UNAVAILABLE",
      "Account name enquiry is temporarily unavailable. Please try again later.",
    );
  }
  if (isRetryableProviderError(error)) {
    return new TransferError(
      503,
      "ACCOUNT_RESOLUTION_UNAVAILABLE",
      "We couldn't verify that account right now. Please try again.",
      undefined,
      error.retryAfterSeconds ?? undefined,
    );
  }
  if (
    RESOLVE_BUSINESS_CODES.has(error.code) ||
    error.status === 400 ||
    error.status === 422
  ) {
    return new TransferError(
      422,
      "ACCOUNT_RESOLUTION_FAILED",
      "We couldn't resolve that account. Check the bank and account number.",
    );
  }
  return new TransferError(
    502,
    "ACCOUNT_RESOLUTION_PROVIDER_ERROR",
    "We couldn't verify that account right now. Please try again later.",
  );
}

/** List banks that beneficiary transfers can go to. */
export async function listBanks(
  options: { currency?: string; provider?: HePaidProvider } = {},
): Promise<HePaidBank[]> {
  const currency = normalizeCurrency(options.currency);
  const provider = options.provider ?? getHePaidProvider();
  try {
    return await provider.listBanks(currency);
  } catch (error) {
    if (error instanceof HePaidError) throw mapBankError(error);
    throw error;
  }
}

/** Name enquiry for a beneficiary bank account. */
export async function resolveBankAccount(
  input: {
    bankCode: string;
    accountNumber: string;
    currency?: string;
    provider?: HePaidProvider;
  },
): Promise<ResolvedBankAccountView> {
  const currency = normalizeCurrency(input.currency);
  const bankCode = typeof input.bankCode === "string" ? input.bankCode.trim() : "";
  if (!bankCode || bankCode.length > 20 || /\s/.test(bankCode)) {
    throw new TransferError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { bankCode: "Choose a bank." },
    );
  }
  let accountNumber: string;
  try {
    accountNumber = normalizeAccountNumber(input.accountNumber);
  } catch (error) {
    if (error instanceof BeneficiaryProtectionError) {
      throw new TransferError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        { accountNumber: error.message },
      );
    }
    throw error;
  }

  const provider = input.provider ?? getHePaidProvider();
  let resolved: HePaidResolvedBankAccount;
  try {
    resolved = await provider.resolveBankAccount({
      currency,
      bankCode,
      accountNumber,
    });
  } catch (error) {
    if (error instanceof HePaidError) throw mapResolveError(error);
    throw error;
  }

  return {
    bankCode: resolved.bankCode,
    bankName: resolved.bankName,
    accountName: resolved.accountName,
    accountNumberMasked: maskAccountNumber(resolved.accountNumber),
  };
}

function transferReferenceForAllocation(allocationId: string): string {
  return `trf:${allocationId}`;
}

function ledgerReferenceForTransfer(transferId: string): string {
  return `ltx:trf:${transferId}`;
}

function reversalReferenceForTransfer(transferId: string): string {
  return `rev:trf:${transferId}`;
}

function feeReferenceForTransfer(transferId: string): string {
  return `ltx:trf-fee:${transferId}`;
}

async function getLedgerFeeMinor(
  tx: TransferTx,
  ledgerTransactionId: string,
): Promise<number> {
  const [row] = await tx
    .select({
      total: sql<string>`coalesce(sum(${schema.ledgerEntries.amountMinor}), 0)::text`,
    })
    .from(schema.ledgerEntries)
    .innerJoin(
      schema.ledgerAccounts,
      eq(schema.ledgerEntries.accountId, schema.ledgerAccounts.id),
    )
    .where(
      and(
        eq(schema.ledgerEntries.transactionId, ledgerTransactionId),
        eq(schema.ledgerAccounts.code, "fee_expense"),
      ),
    );
  return Number(row?.total ?? "0");
}

async function loadAllocationContext(
  db: Database,
  allocationId: string,
): Promise<AllocationContext | null> {
  const [row] = await db
    .select({
      allocation: schema.splitAllocations,
      execution: schema.splitExecutions,
    })
    .from(schema.splitAllocations)
    .innerJoin(
      schema.splitExecutions,
      eq(schema.splitAllocations.executionId, schema.splitExecutions.id),
    )
    .where(eq(schema.splitAllocations.id, allocationId))
    .limit(1);
  return row ?? null;
}

async function loadBeneficiary(
  db: Database,
  beneficiaryId: string,
  userId: string,
): Promise<BeneficiaryRecord> {
  const [beneficiary] = await db
    .select()
    .from(schema.beneficiaries)
    .where(
      and(
        eq(schema.beneficiaries.id, beneficiaryId),
        eq(schema.beneficiaries.userId, userId),
      ),
    )
    .limit(1);
  if (!beneficiary || beneficiary.deletedAt) {
    throw new TransferError(
      409,
      "BENEFICIARY_UNAVAILABLE",
      "This beneficiary is no longer available for transfers.",
    );
  }
  return beneficiary;
}

function buildTransferNarration(beneficiary: BeneficiaryRecord): string {
  const narration = beneficiary.narration?.trim();
  if (narration) return narration.slice(0, 100);
  const name = beneficiary.name.trim() || "beneficiary";
  return `PaySplit transfer to ${name}`.slice(0, 100);
}

async function buildProviderTransferInput(
  transfer: TransferRecord,
  beneficiary: BeneficiaryRecord,
  allocation: SplitAllocationRecord,
  provider: HePaidProvider,
): Promise<{ input: HePaidCreateTransferInput; accountName: string }> {
  let accountNumber: string;
  try {
    accountNumber = revealBeneficiaryAccountNumber(
      beneficiary.accountNumberEncrypted,
    );
  } catch {
    throw new TransferError(
      409,
      "BENEFICIARY_ACCOUNT_UNAVAILABLE",
      "The saved beneficiary account number cannot be used for a transfer.",
    );
  }

  let accountName = transfer.accountName?.trim() || beneficiary.accountName?.trim();
  let bankName = beneficiary.bankName;
  if (!accountName) {
    try {
      const resolved = await provider.resolveBankAccount({
        currency: transfer.currency,
        bankCode: transfer.bankCode,
        accountNumber,
      });
      accountName = resolved.accountName;
      bankName = resolved.bankName || bankName;
    } catch (error) {
      if (error instanceof HePaidError) throw mapResolveError(error);
      throw error;
    }
  }
  if (!accountName) {
    throw new TransferError(
      409,
      "BENEFICIARY_UNAVAILABLE",
      "The beneficiary account name could not be resolved.",
    );
  }

  return {
    accountName,
    input: {
      reference: transfer.providerReference,
      amount: transfer.amountMinor,
      currency: transfer.currency,
      recipient: {
        bankCode: transfer.bankCode,
        bankName,
        accountNumber,
        accountName,
      },
      narration: buildTransferNarration(beneficiary),
      metadata: {
        allocationId: allocation.id,
        transferId: transfer.id,
        beneficiaryId: beneficiary.id,
      },
      sourceWallet: null,
    },
  };
}

function buildTransferLedgerEntries(
  amountMinor: number,
  feeMinor: number,
  userSalaryAccountId: string,
  beneficiaryPayoutAccountId: string,
  feeExpenseAccountId: string,
  platformCashAccountId: string,
): LedgerEntryInput[] {
  const entries: LedgerEntryInput[] = [
    {
      accountId: userSalaryAccountId,
      direction: "debit",
      amountMinor,
    },
    {
      accountId: beneficiaryPayoutAccountId,
      direction: "credit",
      amountMinor,
    },
  ];
  if (feeMinor > 0) {
    entries.push(
      {
        accountId: feeExpenseAccountId,
        direction: "debit",
        amountMinor: feeMinor,
      },
      {
        accountId: platformCashAccountId,
        direction: "credit",
        amountMinor: feeMinor,
      },
    );
  }
  return entries;
}

function resolveNextTransferStatus(
  current: TransferStatus,
  providerStatus: HePaidTransferStatus,
): TransferStatus {
  // Failed and reversed are terminal. A succeeded transfer can only move to
  // reversed when the receiving bank returns the money.
  if (current === "failed" || current === "reversed") return current;
  if (providerStatus === "Reversed") {
    if (
      current === "succeeded" ||
      current === "pending" ||
      current === "processing" ||
      current === "initiated" ||
      current === "uncertain"
    ) {
      return "reversed";
    }
    return current;
  }
  if (current === "succeeded") return "succeeded";

  switch (providerStatus) {
    case "Pending":
      // Never move backwards from processing to pending.
      return current === "processing" ? "processing" : "pending";
    case "Processing":
      return "processing";
    case "Succeeded":
      return "succeeded";
    case "Failed":
      return "failed";
    default:
      return current;
  }
}

function allocationStatusForTransfer(
  status: TransferStatus,
): SplitAllocationRecord["status"] {
  switch (status) {
    case "succeeded":
      return "succeeded";
    case "failed":
      return "failed";
    case "reversed":
      return "reversed";
    case "pending":
    case "processing":
    case "initiated":
    case "uncertain":
    default:
      return "processing";
  }
}

async function ensureTransferLedger(
  tx: TransferTx,
  transfer: TransferRecord,
  allocation: SplitAllocationRecord,
  nextStatus: TransferStatus,
  failureReason: string | null,
  ledgerFeeMinor: number = transfer.feeMinor,
): Promise<typeof schema.ledgerTransactions.$inferSelect> {
  const platform = await ensurePlatformAccounts(tx);
  const salaryAccount = await ensureUserSalaryAccount(transfer.userId, tx);
  const reference = ledgerReferenceForTransfer(transfer.id);
  const entries = buildTransferLedgerEntries(
    transfer.amountMinor,
    ledgerFeeMinor,
    salaryAccount.id,
    platform.beneficiary_payout.id,
    platform.fee_expense.id,
    platform.platform_cash.id,
  );

  const posted = await postLedgerTransaction(
    {
      reference,
      idempotencyKey: reference,
      type: "beneficiary_transfer",
      status: "pending",
      userId: transfer.userId,
      amountMinor: transfer.amountMinor,
      currency: transfer.currency,
      description: "Beneficiary transfer",
      splitExecutionId: allocation.executionId,
      splitAllocationId: allocation.id,
      transferId: transfer.id,
      metadata: {
        provider: transfer.provider,
        providerReference: transfer.providerReference,
        allocationId: allocation.id,
        beneficiaryId: transfer.beneficiaryId,
        bankCode: transfer.bankCode,
        accountNumberMasked: transfer.accountNumberMasked,
      },
      entries,
    },
    { tx },
  );

  let current = posted.transaction;

  if (nextStatus === "pending") {
    return current;
  }

  if (nextStatus === "processing") {
    if (current.status === "pending") {
      const transitioned = await transitionLedgerTransaction(
        { transactionId: current.id, to: "processing" },
        { tx },
      );
      current = transitioned.transaction;
    }
    return current;
  }

  if (nextStatus === "succeeded") {
    if (current.status === "pending" || current.status === "processing") {
      const transitioned = await transitionLedgerTransaction(
        { transactionId: current.id, to: "succeeded" },
        { tx },
      );
      current = transitioned.transaction;
    }
    return current;
  }

  if (nextStatus === "failed") {
    if (current.status === "pending" || current.status === "processing") {
      const transitioned = await transitionLedgerTransaction(
        {
          transactionId: current.id,
          to: "failed",
          reason: failureReason ?? "provider_failed",
        },
        { tx },
      );
      current = transitioned.transaction;
    }
    return current;
  }

  // Reversed: a reversal after success posts opposite entries through the
  // ledger reversal service. If the success webhook was missed, settle the
  // pending hold first so the reversal is still balanced and auditable.
  if (current.status === "pending" || current.status === "processing") {
    const transitioned = await transitionLedgerTransaction(
      { transactionId: current.id, to: "succeeded" },
      { tx },
    );
    current = transitioned.transaction;
  }
  if (current.status === "succeeded" || current.status === "reversed") {
    const reversal = await reverseLedgerTransaction(
      {
        transactionId: current.id,
        reference: reversalReferenceForTransfer(transfer.id),
        idempotencyKey: reversalReferenceForTransfer(transfer.id),
        description: `Reversal of beneficiary transfer ${transfer.providerReference}`,
        metadata: {
          provider: transfer.provider,
          providerReference: transfer.providerReference,
          transferId: transfer.id,
          allocationId: allocation.id,
          reason: failureReason ?? "provider_reversed",
        },
      },
      { tx },
    );
    current = reversal.original;
  }
  return current;
}

async function applyTransferStateInTx(
  tx: TransferTx,
  transferId: string,
  input: ApplyStateInput,
): Promise<{
  transfer: TransferRecord;
  ledgerTransaction: typeof schema.ledgerTransactions.$inferSelect;
  changed: boolean;
}> {
  const now = new Date();
  const [transfer] = await tx
    .select()
    .from(schema.transfers)
    .where(eq(schema.transfers.id, transferId))
    .limit(1)
    .for("update");
  if (!transfer) {
    throw new TransferError(404, "NOT_FOUND", "Transfer not found.");
  }

  const [allocation] = await tx
    .select()
    .from(schema.splitAllocations)
    .where(eq(schema.splitAllocations.id, transfer.allocationId))
    .limit(1)
    .for("update");
  if (!allocation) {
    throw new TransferError(404, "NOT_FOUND", "Allocation not found.");
  }

  const nextStatus = resolveNextTransferStatus(
    transfer.status,
    input.providerStatus,
  );
  const changed = nextStatus !== transfer.status;

  const [existingLedger] = await tx
    .select({ id: schema.ledgerTransactions.id })
    .from(schema.ledgerTransactions)
    .where(
      eq(schema.ledgerTransactions.reference, ledgerReferenceForTransfer(transfer.id)),
    )
    .limit(1);

  const existingLedgerFeeMinor = existingLedger
    ? await getLedgerFeeMinor(tx, existingLedger.id)
    : null;

  let feeMinor = transfer.feeMinor;
  if (input.feeMinor !== undefined) {
    if (
      !Number.isSafeInteger(input.feeMinor) ||
      input.feeMinor < 0
    ) {
      throw new TransferError(
        502,
        "TRANSFER_PROVIDER_ERROR",
        "The transfer provider returned an invalid fee.",
      );
    }
    if (!existingLedger) {
      feeMinor = input.feeMinor;
    } else if (transfer.feeMinor === 0 && input.feeMinor > 0) {
      // A hold was posted before the provider reported its fee (e.g. after a
      // timeout). Record the fee on the transfer now; the immutable hold keeps
      // its original entries and the fee is posted as a separate ledger tx.
      feeMinor = input.feeMinor;
    }
  }

  const failureReason =
    nextStatus === "failed"
      ? transfer.status === "failed" && transfer.failureReason
        ? transfer.failureReason
        : normalizeFailureReason(input.failureReason, "provider_failed")
      : nextStatus === "reversed"
        ? transfer.status === "reversed" && transfer.failureReason
          ? transfer.failureReason
          : normalizeFailureReason(input.failureReason, "provider_reversed")
        : null;

  const completedAt =
    nextStatus === "succeeded" ||
    nextStatus === "failed" ||
    nextStatus === "reversed"
      ? (transfer.completedAt ?? input.completedAt ?? now)
      : transfer.completedAt;

  const [updated] = await tx
    .update(schema.transfers)
    .set({
      providerTransferId:
        input.providerTransferId ?? transfer.providerTransferId,
      feeMinor,
      status: nextStatus,
      failureReason,
      completedAt,
      lastReconciledAt:
        input.source === "reconcile" || input.source === "webhook"
          ? now
          : transfer.lastReconciledAt,
      updatedAt: now,
    })
    .where(eq(schema.transfers.id, transfer.id))
    .returning();
  if (!updated) {
    throw new TransferError(404, "NOT_FOUND", "Transfer not found.");
  }

  const ledgerTransaction = await ensureTransferLedger(
    tx,
    updated,
    allocation,
    nextStatus,
    failureReason,
    existingLedgerFeeMinor ?? feeMinor,
  );

  // When the transfer hold was created before the provider fee was known, the
  // fee is posted once as its own balanced ledger transaction. Replays are
  // idempotent via the deterministic reference/idempotency key.
  if (
    existingLedgerFeeMinor !== null &&
    feeMinor > existingLedgerFeeMinor &&
    (nextStatus === "succeeded" || nextStatus === "reversed")
  ) {
    const extraFeeMinor = feeMinor - existingLedgerFeeMinor;
    const platform = await ensurePlatformAccounts(tx);
    await postLedgerTransaction(
      {
        reference: feeReferenceForTransfer(transfer.id),
        idempotencyKey: feeReferenceForTransfer(transfer.id),
        type: "fee",
        status: "succeeded",
        userId: updated.userId,
        amountMinor: extraFeeMinor,
        currency: updated.currency,
        description: "Beneficiary transfer provider fee",
        splitExecutionId: allocation.executionId,
        splitAllocationId: allocation.id,
        transferId: updated.id,
        metadata: {
          provider: updated.provider,
          providerReference: updated.providerReference,
          transferId: updated.id,
          allocationId: allocation.id,
          feeMinor: extraFeeMinor,
        },
        entries: [
          {
            accountId: platform.fee_expense.id,
            direction: "debit",
            amountMinor: extraFeeMinor,
          },
          {
            accountId: platform.platform_cash.id,
            direction: "credit",
            amountMinor: extraFeeMinor,
          },
        ],
      },
      { tx },
    );
  }

  await tx
    .update(schema.splitAllocations)
    .set({
      status: allocationStatusForTransfer(nextStatus),
      reason:
        nextStatus === "failed" || nextStatus === "reversed"
          ? failureReason
          : nextStatus === "succeeded"
            ? null
            : allocation.reason,
      ledgerTransactionId: ledgerTransaction.id,
      transferId: updated.id,
      updatedAt: now,
    })
    .where(eq(schema.splitAllocations.id, allocation.id));

  await recomputeSplitExecutionStatus(tx, allocation.executionId, { now });

  if (changed) {
    await writeAuditLog(tx, {
      actorType: "system",
      action:
        nextStatus === "reversed"
          ? "transfer.reversed"
          : nextStatus === "succeeded"
            ? "transfer.succeeded"
            : nextStatus === "failed"
              ? "transfer.failed"
              : nextStatus === "processing"
                ? "transfer.processing"
                : nextStatus === "pending"
                  ? "transfer.pending"
                  : "transfer.updated",
      entityType: "transfer",
      entityId: updated.id,
      metadata: {
        allocationId: allocation.id,
        beneficiaryId: updated.beneficiaryId,
        providerReference: updated.providerReference,
        status: nextStatus,
        feeMinor,
        bankCode: updated.bankCode,
        accountNumberMasked: updated.accountNumberMasked,
        ...(failureReason ? { failureReason } : {}),
      },
    });
  }

  return { transfer: updated, ledgerTransaction, changed };
}

/**
 * Apply a provider transfer DTO (from create, webhook or reconcile) to the
 * local transfer, ledger and allocation. Idempotent and safe to call for
 * duplicate webhooks or repeated reconciliation passes.
 */
export async function applyProviderTransferState(
  transferId: string,
  dto: HePaidTransfer,
  options: {
    db?: Database;
    source?: "create" | "webhook" | "reconcile";
  } = {},
): Promise<{
  transfer: TransferView;
  ledgerTransactionId: string;
  changed: boolean;
}> {
  const db = options.db ?? getDb();
  const [existing] = await db
    .select()
    .from(schema.transfers)
    .where(eq(schema.transfers.id, transferId))
    .limit(1);
  if (!existing) {
    throw new TransferError(404, "NOT_FOUND", "Transfer not found.");
  }
  if (dto.reference !== existing.providerReference) {
    throw new TransferError(
      502,
      "TRANSFER_PROVIDER_MISMATCH",
      "The provider returned a different transfer reference.",
    );
  }
  if (
    dto.amount !== existing.amountMinor ||
    dto.currency !== existing.currency
  ) {
    throw new TransferError(
      502,
      "TRANSFER_PROVIDER_MISMATCH",
      "The provider returned a transfer with a different amount or currency.",
    );
  }
  if (
    existing.providerTransferId &&
    existing.providerTransferId !== dto.id
  ) {
    throw new TransferError(
      502,
      "TRANSFER_PROVIDER_MISMATCH",
      "The provider returned a different transfer id.",
    );
  }

  const result = await db.transaction(async (tx) => {
    return applyTransferStateInTx(tx, transferId, {
      providerStatus: dto.status,
      providerTransferId: dto.id,
      feeMinor: dto.fee,
      failureReason: dto.failureReason,
      completedAt: dto.completedAt ? new Date(dto.completedAt) : null,
      source: options.source ?? "create",
    });
  });
  if (result.changed) {
    await notifyTransferStateChange(transferId);
  }
  return {
    transfer: toTransferView(result.transfer),
    ledgerTransactionId: result.ledgerTransaction.id,
    changed: result.changed,
  };
}

async function markTransferFailedFromProviderRejection(
  transferId: string,
  failureReason: string,
  options: { db?: Database } = {},
): Promise<TransferView> {
  const db = options.db ?? getDb();
  const result = await db.transaction(async (tx) => {
    return applyTransferStateInTx(tx, transferId, {
      providerStatus: "Failed",
      failureReason,
      source: "rejection",
    });
  });
  if (result.changed) {
    await notifyTransferStateChange(transferId);
  }
  return toTransferView(result.transfer);
}

async function markTransferUncertain(
  transfer: TransferRecord,
  error: HePaidError,
  options: { db?: Database } = {},
): Promise<TransferView> {
  const db = options.db ?? getDb();
  const now = new Date();
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, transfer.id))
      .limit(1)
      .for("update");
    if (!locked) {
      throw new TransferError(404, "NOT_FOUND", "Transfer not found.");
    }
    if (
      locked.status === "succeeded" ||
      locked.status === "failed" ||
      locked.status === "reversed"
    ) {
      return toTransferView(locked);
    }
    const [allocation] = await tx
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.id, locked.allocationId))
      .limit(1)
      .for("update");
    if (!allocation) {
      throw new TransferError(404, "NOT_FOUND", "Allocation not found.");
    }

    const nextStatus = locked.status === "initiated" ? "uncertain" : locked.status;
    const [updated] = await tx
      .update(schema.transfers)
      .set({
        status: nextStatus,
        failureReason: normalizeFailureReason(error.code, "provider_uncertain"),
        lastReconciledAt: now,
        updatedAt: now,
      })
      .where(eq(schema.transfers.id, locked.id))
      .returning();
    if (!updated) {
      throw new TransferError(404, "NOT_FOUND", "Transfer not found.");
    }

    // Reserve the amount immediately with a pending hold so an unresolved
    // timeout can never make the same funds available to another split.
    const [existingLedger] = await tx
      .select({ id: schema.ledgerTransactions.id })
      .from(schema.ledgerTransactions)
      .where(
        eq(
          schema.ledgerTransactions.reference,
          ledgerReferenceForTransfer(updated.id),
        ),
      )
      .limit(1);
    const ledgerFeeMinor = existingLedger
      ? await getLedgerFeeMinor(tx, existingLedger.id)
      : 0;
    const ledgerTransaction = await ensureTransferLedger(
      tx,
      updated,
      allocation,
      "pending",
      null,
      ledgerFeeMinor,
    );
    await tx
      .update(schema.splitAllocations)
      .set({
        status: "processing",
        ledgerTransactionId: ledgerTransaction.id,
        transferId: updated.id,
        updatedAt: now,
      })
      .where(eq(schema.splitAllocations.id, allocation.id));

    await writeAuditLog(tx, {
      actorType: "system",
      action: "transfer.uncertain",
      entityType: "transfer",
      entityId: updated.id,
      metadata: {
        allocationId: updated.allocationId,
        providerReference: updated.providerReference,
        reason: error.code,
        attemptCount: updated.attemptCount,
        accountNumberMasked: updated.accountNumberMasked,
      },
    });
    return toTransferView(updated);
  });
}

async function callProviderCreate(
  transfer: TransferRecord,
  allocation: SplitAllocationRecord,
  beneficiary: BeneficiaryRecord,
  provider: HePaidProvider,
  db: Database,
  flags: CreateCallFlags,
): Promise<InitiateTransferResult> {
  let built: { input: HePaidCreateTransferInput; accountName: string };
  try {
    built = await buildProviderTransferInput(
      transfer,
      beneficiary,
      allocation,
      provider,
    );
  } catch (error) {
    if (error instanceof TransferError && error.status === 409) {
      const view = await markTransferFailedFromProviderRejection(
        transfer.id,
        error.code.toLowerCase(),
        { db },
      );
      return { ...flags, transfer: view };
    }
    throw error;
  }

  if (built.accountName && built.accountName !== transfer.accountName) {
    await db
      .update(schema.transfers)
      .set({ accountName: built.accountName, updatedAt: new Date() })
      .where(eq(schema.transfers.id, transfer.id));
    transfer = { ...transfer, accountName: built.accountName };
  }

  try {
    const dto = await provider.createTransfer(
      built.input,
      transfer.idempotencyKey,
    );
    const applied = await applyProviderTransferState(transfer.id, dto, { db });
    return {
      ...flags,
      transfer: applied.transfer,
    };
  } catch (error) {
    if (!(error instanceof HePaidError)) throw error;
    if (error.code === "duplicate_reference") {
      try {
        const existingDto = await provider.getTransfer(
          transfer.providerReference,
        );
        const applied = await applyProviderTransferState(
          transfer.id,
          existingDto,
          { db, source: "reconcile" },
        );
        return {
          ...flags,
          reconciled: true,
          transfer: applied.transfer,
        };
      } catch (lookupError) {
        if (lookupError instanceof HePaidError) {
          if (lookupError.code === "not_found") {
            const view = await markTransferFailedFromProviderRejection(
              transfer.id,
              normalizeFailureReason(error.code, "provider_rejected"),
              { db },
            );
            return { ...flags, transfer: view };
          }
          if (isRetryableProviderError(lookupError)) {
            const view = await markTransferUncertain(transfer, lookupError, {
              db,
            });
            return { ...flags, transfer: view };
          }
          throw mapProviderError(lookupError);
        }
        throw lookupError;
      }
    }
    if (isRetryableProviderError(error)) {
      const view = await markTransferUncertain(transfer, error, { db });
      return { ...flags, transfer: view };
    }
    const view = await markTransferFailedFromProviderRejection(
      transfer.id,
      normalizeFailureReason(error.code, "provider_rejected"),
      { db },
    );
    return { ...flags, transfer: view };
  }
}

async function retryTransferCreate(
  transfer: TransferRecord,
  provider: HePaidProvider,
  db: Database,
  flags: CreateCallFlags,
): Promise<InitiateTransferResult> {
  const context = await loadAllocationContext(db, transfer.allocationId);
  if (!context) {
    throw new TransferError(404, "NOT_FOUND", "Allocation not found.");
  }
  await requireEligibleFinancialUser(transfer.userId);
  const beneficiary = await loadBeneficiary(
    db,
    transfer.beneficiaryId,
    transfer.userId,
  );

  const now = new Date();
  const [updated] = await db
    .update(schema.transfers)
    .set({
      attemptCount: sql`${schema.transfers.attemptCount} + 1`,
      updatedAt: now,
    })
    .where(eq(schema.transfers.id, transfer.id))
    .returning();
  if (!updated) {
    throw new TransferError(404, "NOT_FOUND", "Transfer not found.");
  }

  await writeAuditLog(db, {
    actorType: "system",
    action: "transfer.retry_attempt",
    entityType: "transfer",
    entityId: updated.id,
    metadata: {
      allocationId: updated.allocationId,
      providerReference: updated.providerReference,
      previousStatus: transfer.status,
      attemptCount: updated.attemptCount,
      idempotencyKey: updated.idempotencyKey,
    },
  });

  return callProviderCreate(
    updated,
    context.allocation,
    beneficiary,
    provider,
    db,
    { ...flags, retried: true },
  );
}

async function handleExistingTransfer(
  transfer: TransferRecord,
  provider: HePaidProvider,
  db: Database,
): Promise<InitiateTransferResult> {
  if (
    transfer.status === "succeeded" ||
    transfer.status === "failed" ||
    transfer.status === "reversed"
  ) {
    return {
      transfer: toTransferView(transfer),
      created: false,
      reconciled: false,
      retried: false,
    };
  }
  if (transfer.status === "pending" || transfer.status === "processing") {
    return {
      transfer: toTransferView(transfer),
      created: false,
      reconciled: false,
      retried: false,
    };
  }

  // `initiated` or `uncertain`: query the provider before any retry so a
  // timed-out request that actually succeeded is never sent twice.
  try {
    const dto = await provider.getTransfer(transfer.providerReference);
    const applied = await applyProviderTransferState(transfer.id, dto, {
      db,
      source: "reconcile",
    });
    return {
      transfer: applied.transfer,
      created: false,
      reconciled: true,
      retried: false,
    };
  } catch (error) {
    if (!(error instanceof HePaidError)) throw error;
    if (error.code === "not_found") {
      return retryTransferCreate(transfer, provider, db, {
        created: false,
        reconciled: false,
        retried: true,
      });
    }
    if (isRetryableProviderError(error)) {
      const view = await markTransferUncertain(transfer, error, { db });
      return {
        transfer: view,
        created: false,
        reconciled: true,
        retried: false,
      };
    }
    throw mapProviderError(error);
  }
}

/**
 * Create (or idempotently return) the single beneficiary transfer for a split
 * allocation. The deterministic `trf:{allocationId}` reference and idempotency
 * key are reused for every retry. Provider timeouts become `uncertain`; a
 * retry always queries the provider first and only re-submits with the same
 * key when the provider has no record.
 */
export async function initiateTransferForAllocation(
  allocationId: string,
  options: InitiateTransferOptions = {},
): Promise<InitiateTransferResult> {
  const db = options.db ?? getDb();
  const provider = options.provider ?? getHePaidProvider();

  const context = await loadAllocationContext(db, allocationId);
  if (!context) {
    throw new TransferError(404, "NOT_FOUND", "Allocation not found.");
  }
  const { allocation, execution } = context;
  if (options.userId && execution.userId !== options.userId) {
    throw new TransferError(404, "NOT_FOUND", "Allocation not found.");
  }
  if (allocation.destinationType !== "beneficiary") {
    throw new TransferError(
      409,
      "NOT_BENEFICIARY_ALLOCATION",
      "Only beneficiary allocations can create a bank transfer.",
    );
  }
  if (allocation.allocatedMinor <= 0) {
    throw new TransferError(
      409,
      "INVALID_ALLOCATION_AMOUNT",
      "The allocation amount is too small to transfer.",
    );
  }
  if (allocation.status === "skipped") {
    throw new TransferError(
      409,
      "ALLOCATION_SKIPPED",
      "Skipped allocations cannot be transferred.",
    );
  }

  const [existing] = await db
    .select()
    .from(schema.transfers)
    .where(eq(schema.transfers.allocationId, allocationId))
    .limit(1);
  if (existing) {
    return handleExistingTransfer(existing, provider, db);
  }

  if (
    allocation.status === "succeeded" ||
    allocation.status === "failed" ||
    allocation.status === "reversed"
  ) {
    throw new TransferError(
      409,
      "ALLOCATION_ALREADY_FINALIZED",
      "This allocation is already finalized.",
    );
  }

  await requireEligibleFinancialUser(execution.userId);
  const beneficiary = await loadBeneficiary(
    db,
    allocation.destinationId,
    execution.userId,
  );

  const reference = transferReferenceForAllocation(allocation.id);
  const now = new Date();
  const created = await db.transaction(async (tx) => {
    const [duplicate] = await tx
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.allocationId, allocation.id))
      .limit(1)
      .for("update");
    if (duplicate) return { existing: duplicate as TransferRecord | null };

    const salaryAccount = await ensureUserSalaryAccount(execution.userId, tx);
    await tx
      .select()
      .from(schema.ledgerAccounts)
      .where(eq(schema.ledgerAccounts.id, salaryAccount.id))
      .limit(1)
      .for("update");
    const available = await getAvailableBalance(salaryAccount.id, tx);
    if (available < allocation.allocatedMinor) {
      throw new TransferError(
        409,
        "INSUFFICIENT_FUNDS",
        "There are not enough available funds for this transfer.",
      );
    }

    const [inserted] = await tx
      .insert(schema.transfers)
      .values({
        userId: execution.userId,
        allocationId: allocation.id,
        beneficiaryId: beneficiary.id,
        provider: PROVIDER,
        providerReference: reference,
        idempotencyKey: reference,
        amountMinor: allocation.allocatedMinor,
        feeMinor: 0,
        currency: execution.currency,
        status: "initiated",
        failureReason: null,
        bankCode: beneficiary.bankCode,
        accountNumberMasked: beneficiary.accountNumberMasked,
        accountName: beneficiary.accountName,
        attemptCount: 1,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();

    if (!inserted) {
      const [concurrent] = await tx
        .select()
        .from(schema.transfers)
        .where(eq(schema.transfers.allocationId, allocation.id))
        .limit(1);
      return { existing: concurrent ?? null };
    }

    await tx
      .update(schema.splitAllocations)
      .set({
        status: "processing",
        transferId: inserted.id,
        updatedAt: now,
      })
      .where(eq(schema.splitAllocations.id, allocation.id));

    await writeAuditLog(tx, {
      actorType: "system",
      action: "transfer.initiated",
      entityType: "transfer",
      entityId: inserted.id,
      metadata: {
        allocationId: allocation.id,
        beneficiaryId: beneficiary.id,
        providerReference: reference,
        amountMinor: inserted.amountMinor,
        currency: inserted.currency,
        bankCode: inserted.bankCode,
        accountNumberMasked: inserted.accountNumberMasked,
      },
    });

    return { created: inserted as TransferRecord | undefined, existing: null };
  });

  if (created.existing) {
    return handleExistingTransfer(created.existing, provider, db);
  }
  if (!created.created) {
    throw new TransferError(
      409,
      "TRANSFER_CONFLICT",
      "The transfer could not be created or replayed.",
    );
  }

  return callProviderCreate(
    created.created,
    allocation,
    beneficiary,
    provider,
    db,
    { created: true, reconciled: false, retried: false },
  );
}

/**
 * Reserve a beneficiary split allocation inside an existing DB transaction.
 * Creates the single deterministic transfer row for the allocation and posts
 * its pending ledger hold immediately, before any provider call. The split
 * engine calls this while materializing a plan so concurrent runs (automatic
 * or manual) cannot spend the same salary funds twice.
 */
export async function reserveTransferForAllocationInTx(
  tx: TransferTx,
  allocation: SplitAllocationRecord,
  execution: SplitExecutionRecord,
  beneficiary: BeneficiaryRecord,
  options: { now?: Date } = {},
): Promise<{
  transfer: TransferRecord;
  ledgerTransactionId: string;
  created: boolean;
}> {
  const now = options.now ?? new Date();
  const [existing] = await tx
    .select()
    .from(schema.transfers)
    .where(eq(schema.transfers.allocationId, allocation.id))
    .limit(1)
    .for("update");
  if (existing) {
    let ledgerTransactionId = allocation.ledgerTransactionId;
    if (!ledgerTransactionId) {
      const [ledger] = await tx
        .select({ id: schema.ledgerTransactions.id })
        .from(schema.ledgerTransactions)
        .where(
          eq(
            schema.ledgerTransactions.reference,
            ledgerReferenceForTransfer(existing.id),
          ),
        )
        .limit(1);
      ledgerTransactionId = ledger?.id ?? existing.id;
    }
    return {
      transfer: existing as TransferRecord,
      ledgerTransactionId,
      created: false,
    };
  }

  if (allocation.destinationType !== "beneficiary") {
    throw new TransferError(
      409,
      "NOT_BENEFICIARY_ALLOCATION",
      "Only beneficiary allocations can reserve a bank transfer.",
    );
  }
  if (allocation.allocatedMinor <= 0) {
    throw new TransferError(
      409,
      "INVALID_ALLOCATION_AMOUNT",
      "The allocation amount is too small to transfer.",
    );
  }
  if (
    beneficiary.id !== allocation.destinationId ||
    beneficiary.userId !== execution.userId
  ) {
    throw new TransferError(404, "NOT_FOUND", "Beneficiary not found.");
  }
  if (beneficiary.deletedAt) {
    throw new TransferError(
      409,
      "BENEFICIARY_UNAVAILABLE",
      "This beneficiary is no longer available for transfers.",
    );
  }

  const salaryAccount = await ensureUserSalaryAccount(execution.userId, tx);
  await tx
    .select()
    .from(schema.ledgerAccounts)
    .where(eq(schema.ledgerAccounts.id, salaryAccount.id))
    .limit(1)
    .for("update");
  const available = await getAvailableBalance(salaryAccount.id, tx);
  if (available < allocation.allocatedMinor) {
    throw new TransferError(
      409,
      "INSUFFICIENT_FUNDS",
      "There are not enough available funds for this transfer.",
    );
  }

  const reference = transferReferenceForAllocation(allocation.id);
  const [inserted] = await tx
    .insert(schema.transfers)
    .values({
      userId: execution.userId,
      allocationId: allocation.id,
      beneficiaryId: beneficiary.id,
      provider: PROVIDER,
      providerReference: reference,
      idempotencyKey: reference,
      amountMinor: allocation.allocatedMinor,
      feeMinor: 0,
      currency: execution.currency,
      status: "initiated",
      failureReason: null,
      bankCode: beneficiary.bankCode,
      accountNumberMasked: beneficiary.accountNumberMasked,
      accountName: beneficiary.accountName,
      attemptCount: 1,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning();
  if (!inserted) {
    const [concurrent] = await tx
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.allocationId, allocation.id))
      .limit(1);
    if (!concurrent) {
      throw new TransferError(
        409,
        "TRANSFER_CONFLICT",
        "The transfer could not be reserved.",
      );
    }
    let ledgerTransactionId = allocation.ledgerTransactionId;
    if (!ledgerTransactionId) {
      const [ledger] = await tx
        .select({ id: schema.ledgerTransactions.id })
        .from(schema.ledgerTransactions)
        .where(
          eq(
            schema.ledgerTransactions.reference,
            ledgerReferenceForTransfer(concurrent.id),
          ),
        )
        .limit(1);
      ledgerTransactionId = ledger?.id ?? concurrent.id;
    }
    return { transfer: concurrent, ledgerTransactionId, created: false };
  }

  const holdLedger = await ensureTransferLedger(
    tx,
    inserted as TransferRecord,
    allocation,
    "pending",
    null,
    0,
  );

  await tx
    .update(schema.splitAllocations)
    .set({
      status: "processing",
      transferId: inserted.id,
      ledgerTransactionId: holdLedger.id,
      updatedAt: now,
    })
    .where(eq(schema.splitAllocations.id, allocation.id));

  await writeAuditLog(tx, {
    actorType: "system",
    action: "transfer.initiated",
    entityType: "transfer",
    entityId: inserted.id,
    metadata: {
      allocationId: allocation.id,
      beneficiaryId: beneficiary.id,
      providerReference: reference,
      amountMinor: inserted.amountMinor,
      currency: inserted.currency,
      bankCode: inserted.bankCode,
      accountNumberMasked: inserted.accountNumberMasked,
    },
  });

  return {
    transfer: inserted as TransferRecord,
    ledgerTransactionId: holdLedger.id,
    created: true,
  };
}

/**
 * Submit a previously reserved transfer to the provider. Freshly reserved
 * transfers are submitted with their deterministic `trf:{allocationId}` key;
 * already-submitted pending/uncertain transfers are reconciled through the
 * normal idempotent transfer path.
 */
export async function submitReservedTransferForAllocation(
  allocationId: string,
  options: InitiateTransferOptions = {},
): Promise<InitiateTransferResult> {
  const db = options.db ?? getDb();
  const provider = options.provider ?? getHePaidProvider();

  const context = await loadAllocationContext(db, allocationId);
  if (!context) {
    throw new TransferError(404, "NOT_FOUND", "Allocation not found.");
  }
  const { allocation, execution } = context;
  if (options.userId && execution.userId !== options.userId) {
    throw new TransferError(404, "NOT_FOUND", "Allocation not found.");
  }
  if (allocation.destinationType !== "beneficiary") {
    throw new TransferError(
      409,
      "NOT_BENEFICIARY_ALLOCATION",
      "Only beneficiary allocations can create a bank transfer.",
    );
  }

  const [transfer] = await db
    .select()
    .from(schema.transfers)
    .where(eq(schema.transfers.allocationId, allocationId))
    .limit(1);
  if (!transfer) {
    throw new TransferError(
      409,
      "TRANSFER_NOT_RESERVED",
      "This allocation has not reserved a transfer yet.",
    );
  }
  if (transfer.status !== "initiated") {
    return handleExistingTransfer(transfer, provider, db);
  }

  await requireEligibleFinancialUser(execution.userId);
  const beneficiary = await loadBeneficiary(
    db,
    transfer.beneficiaryId,
    execution.userId,
  );
  return callProviderCreate(
    transfer,
    allocation,
    beneficiary,
    provider,
    db,
    { created: false, reconciled: false, retried: false },
  );
}

/**
 * Fail an allocation's reserved transfer from outside the provider-creation
 * path (for example if a saved beneficiary was removed before submission).
 * Releases the pending hold through the normal failed-transfer transition.
 */
export async function failTransferForAllocation(
  allocationId: string,
  reason: string,
  options: { db?: Database } = {},
): Promise<TransferView | null> {
  const db = options.db ?? getDb();
  const [transfer] = await db
    .select()
    .from(schema.transfers)
    .where(eq(schema.transfers.allocationId, allocationId))
    .limit(1);
  if (!transfer) return null;
  const view = await markTransferFailedFromProviderRejection(
    transfer.id,
    normalizeFailureReason(reason, "transfer_rejected"),
    { db },
  );
  return view;
}

/**
 * Handle a `transfer.succeeded` / `transfer.failed` / `transfer.reversed`
 * webhook. Unknown transfers and unrelated event types are ignored.
 */
export async function processTransferWebhookEvent(
  event: { type: string; data: unknown },
  options: { provider?: HePaidProvider; db?: Database } = {},
): Promise<"processed" | "ignored"> {
  const parsed = parseHePaidTransferWebhookEvent(event);
  if (!parsed) return "ignored";

  const db = options.db ?? getDb();
  const dto = parsed.transfer;
  const [byReference] = await db
    .select()
    .from(schema.transfers)
    .where(
      and(
        eq(schema.transfers.provider, PROVIDER),
        eq(schema.transfers.providerReference, dto.reference),
      ),
    )
    .limit(1);
  let transfer: TransferRecord | undefined = byReference;
  if (!transfer) {
    const [byProviderId] = await db
      .select()
      .from(schema.transfers)
      .where(
        and(
          eq(schema.transfers.provider, PROVIDER),
          eq(schema.transfers.providerTransferId, dto.id),
        ),
      )
      .limit(1);
    transfer = byProviderId;
  }
  if (!transfer) return "ignored";

  await applyProviderTransferState(transfer.id, dto, { db, source: "webhook" });
  return "processed";
}

/**
 * Reconcile one transfer with the provider. An uncertain transfer whose
 * provider record does not exist is re-submitted with the same idempotency
 * key and reference; a transfer with a provider record is updated from it.
 */
export async function reconcileTransfer(
  transferId: string,
  options: TransferServiceOptions = {},
): Promise<ReconcileTransferResult> {
  const db = options.db ?? getDb();
  const provider = options.provider ?? getHePaidProvider();
  const [transfer] = await db
    .select()
    .from(schema.transfers)
    .where(eq(schema.transfers.id, transferId))
    .limit(1);
  if (!transfer) {
    throw new TransferError(404, "NOT_FOUND", "Transfer not found.");
  }
  if (
    transfer.status === "succeeded" ||
    transfer.status === "failed" ||
    transfer.status === "reversed"
  ) {
    return {
      transfer: toTransferView(transfer),
      reconciled: false,
      retried: false,
      outcome: "unchanged",
    };
  }

  try {
    const dto = await provider.getTransfer(transfer.providerReference);
    const applied = await applyProviderTransferState(transfer.id, dto, {
      db,
      source: "reconcile",
    });
    return {
      transfer: applied.transfer,
      reconciled: true,
      retried: false,
      outcome: "updated",
    };
  } catch (error) {
    if (!(error instanceof HePaidError)) throw error;
    if (error.code === "not_found") {
      if (transfer.status === "uncertain" || transfer.status === "initiated") {
        const result = await retryTransferCreate(transfer, provider, db, {
          created: false,
          reconciled: false,
          retried: true,
        });
        return {
          transfer: result.transfer,
          reconciled: result.reconciled,
          retried: true,
          outcome: "retried",
        };
      }
      const now = new Date();
      await db
        .update(schema.transfers)
        .set({ lastReconciledAt: now, updatedAt: now })
        .where(eq(schema.transfers.id, transfer.id));
      return {
        transfer: toTransferView(transfer),
        reconciled: true,
        retried: false,
        outcome: "not_found",
      };
    }
    if (isRetryableProviderError(error)) {
      if (transfer.status === "initiated") {
        const view = await markTransferUncertain(transfer, error, { db });
        return {
          transfer: view,
          reconciled: false,
          retried: false,
          outcome: "provider_unavailable",
        };
      }
      const now = new Date();
      await db
        .update(schema.transfers)
        .set({ lastReconciledAt: now, updatedAt: now })
        .where(eq(schema.transfers.id, transfer.id));
      return {
        transfer: toTransferView(transfer),
        reconciled: false,
        retried: false,
        outcome: "provider_unavailable",
      };
    }
    throw mapProviderError(error);
  }
}

/**
 * Batch reconciliation for pending/uncertain transfers. Safe to run
 * repeatedly from a scheduled job.
 */
export async function reconcilePendingTransfers(
  options: TransferServiceOptions & { limit?: number } = {},
): Promise<ReconcileTransfersResult> {
  const db = options.db ?? getDb();
  const provider = options.provider ?? getHePaidProvider();
  const limit = Math.min(200, Math.max(1, options.limit ?? 50));

  const rows = await db
    .select({ id: schema.transfers.id })
    .from(schema.transfers)
    .where(
      inArray(schema.transfers.status, [
        "initiated",
        "uncertain",
        "pending",
        "processing",
      ]),
    )
    .orderBy(asc(schema.transfers.createdAt), asc(schema.transfers.id))
    .limit(limit);

  const result: ReconcileTransfersResult = {
    scanned: rows.length,
    updated: 0,
    retried: 0,
    notFound: 0,
    unavailable: 0,
    errors: 0,
  };

  for (const row of rows) {
    try {
      const outcome = await reconcileTransfer(row.id, { db, provider });
      if (outcome.outcome === "updated") result.updated += 1;
      else if (outcome.outcome === "not_found") result.notFound += 1;
      else if (outcome.outcome === "provider_unavailable") result.unavailable += 1;
      if (outcome.retried) result.retried += 1;
    } catch {
      result.errors += 1;
    }
  }

  return result;
}
