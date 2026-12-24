import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { HePaidError } from "@/lib/hepaid/errors";
import {
  getHePaidProvider,
  type HePaidProvider,
} from "@/lib/hepaid/provider";
import type {
  HePaidFeeBearer,
  HePaidTransaction,
  HePaidTransactionSender,
} from "@/lib/hepaid/transactions";
import { parseHePaidVirtualAccountCredit } from "@/lib/hepaid/webhook-events";
import {
  ensurePlatformAccounts,
  ensureUserSalaryAccount,
} from "@/lib/ledger/accounts";
import { postLedgerTransaction } from "@/lib/ledger/posting";
import { transitionLedgerTransaction } from "@/lib/ledger/transitions";
import type { LedgerEntryInput } from "@/lib/ledger/types";
import { maskAccountNumber } from "@/lib/security/masking";
import { notifySalaryReceived } from "@/lib/notifications/service";
import { executeSplitExecution } from "@/lib/splits/service";

export type SalaryAccountRecord = typeof schema.salaryAccounts.$inferSelect;
export type SalaryPaymentRecord = typeof schema.salaryPayments.$inferSelect;
export type SplitExecutionRecord = typeof schema.splitExecutions.$inferSelect;

export class SalaryCreditError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "SalaryCreditError";
  }
}

type SalaryPaymentStatus = SalaryPaymentRecord["status"];
type ProviderCreditStatus = "pending" | "confirmed" | "failed";

export interface RecordSalaryCreditInput {
  transaction: HePaidTransaction;
  salaryAccount: SalaryAccountRecord;
  source?: "webhook" | "reconcile";
  db?: Database;
  provider?: HePaidProvider;
  /**
   * When set, the salary payment was confirmed by an admin pay-in run: the
   * split execution is linked to that run and uses the `admin` trigger.
   */
  adminRunId?: string;
}

export interface RecordSalaryCreditResult {
  outcome: "processed" | "ignored";
  salaryPaymentId: string | null;
  status: SalaryPaymentStatus | null;
  created: boolean;
  ledgerTransactionId: string | null;
  splitExecutionId: string | null;
}

export interface ReconcileSalaryAccountCreditsOptions {
  provider?: HePaidProvider;
  db?: Database;
  pageSize?: number;
  maxPages?: number;
}

export interface ReconcileSalaryAccountCreditsResult {
  salaryAccountId: string;
  scanned: number;
  processed: number;
  ignored: number;
  createdPayments: number;
}

export interface ReconcilePendingSalaryPaymentsOptions {
  provider?: HePaidProvider;
  db?: Database;
  limit?: number;
}

export interface ReconcilePendingSalaryPaymentsResult {
  scanned: number;
  confirmed: number;
  stillPending: number;
  failed: number;
  ignored: number;
}

function mapProviderStatus(
  status: HePaidTransaction["status"],
): ProviderCreditStatus | null {
  switch (status) {
    case "Succeeded":
      return "confirmed";
    case "Pending":
      return "pending";
    case "Failed":
    case "Abandoned":
      return "failed";
    default:
      return null;
  }
}

function resolveFeeBearer(transaction: HePaidTransaction): HePaidFeeBearer {
  return transaction.feeBearer === "Customer" ? "Customer" : "Organization";
}

function parseTimestamp(value: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function maskSenderAccountNumber(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Recovered credits can already be masked by HePaid; preserve that mask.
  if (/[*•]/.test(trimmed)) return trimmed;
  return maskAccountNumber(trimmed);
}

function buildSenderSnapshot(
  sender: HePaidTransactionSender | null,
): SalaryPaymentRecord["sender"] {
  if (!sender) return null;
  const snapshot = {
    accountName: sender.accountName?.trim() || null,
    bankCode: sender.bankCode?.trim() || null,
    accountNumberMasked: maskSenderAccountNumber(sender.accountNumber),
  };
  if (
    !snapshot.accountName &&
    !snapshot.bankCode &&
    !snapshot.accountNumberMasked
  ) {
    return null;
  }
  return snapshot;
}

function buildLedgerEntries(
  amountMinor: number,
  feeMinor: number,
  feeBearer: HePaidFeeBearer,
  platformCashAccountId: string,
  feeExpenseAccountId: string,
  userSalaryAccountId: string,
): LedgerEntryInput[] {
  if (feeBearer === "Customer") {
    return [
      {
        accountId: platformCashAccountId,
        direction: "debit",
        amountMinor,
      },
      {
        accountId: userSalaryAccountId,
        direction: "credit",
        amountMinor,
      },
    ];
  }
  if (feeMinor === 0) {
    return [
      {
        accountId: platformCashAccountId,
        direction: "debit",
        amountMinor,
      },
      {
        accountId: userSalaryAccountId,
        direction: "credit",
        amountMinor,
      },
    ];
  }
  if (feeMinor >= amountMinor) {
    throw new SalaryCreditError(
      "invalid_credit",
      "Provider fee must be less than the salary amount.",
    );
  }
  return [
    {
      accountId: platformCashAccountId,
      direction: "debit",
      amountMinor: amountMinor - feeMinor,
    },
    {
      accountId: feeExpenseAccountId,
      direction: "debit",
      amountMinor: feeMinor,
    },
    {
      accountId: userSalaryAccountId,
      direction: "credit",
      amountMinor,
    },
  ];
}

async function findSalaryAccountForCredit(
  db: Database,
  virtualAccount: { id: string; reference: string },
): Promise<SalaryAccountRecord | null> {
  if (virtualAccount.id) {
    const [byProviderId] = await db
      .select()
      .from(schema.salaryAccounts)
      .where(
        and(
          eq(schema.salaryAccounts.provider, "hepaid"),
          eq(schema.salaryAccounts.providerAccountId, virtualAccount.id),
        ),
      )
      .limit(1);
    if (byProviderId) return byProviderId;
  }
  const [byReference] = await db
    .select()
    .from(schema.salaryAccounts)
    .where(
      and(
        eq(schema.salaryAccounts.provider, "hepaid"),
        eq(schema.salaryAccounts.providerReference, virtualAccount.reference),
      ),
    )
    .limit(1);
  return byReference ?? null;
}

async function loadSalaryPayment(
  tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
  provider: string,
  providerTransactionId: string,
  providerReference: string,
): Promise<SalaryPaymentRecord | null> {
  const [byTransaction] = await tx
    .select()
    .from(schema.salaryPayments)
    .where(
      and(
        eq(schema.salaryPayments.provider, provider),
        eq(schema.salaryPayments.providerTransactionId, providerTransactionId),
      ),
    )
    .limit(1);
  if (byTransaction) return byTransaction;
  const [byReference] = await tx
    .select()
    .from(schema.salaryPayments)
    .where(
      and(
        eq(schema.salaryPayments.provider, provider),
        eq(schema.salaryPayments.providerReference, providerReference),
      ),
    )
    .limit(1);
  return byReference ?? null;
}

/**
 * Record a provider-confirmed (or pending/failed) virtual-account credit as a
 * salary payment. Idempotent by provider transaction id/reference and by the
 * salary ledger reference. Funds become available only when the provider
 * status is confirmed and the user is KYC approved; a confirmed payment then
 * triggers at most one automatic split execution when active rules exist.
 */
export async function recordSalaryCredit(
  input: RecordSalaryCreditInput,
): Promise<RecordSalaryCreditResult> {
  const { transaction, salaryAccount } = input;
  const db = input.db ?? getDb();

  const providerStatus = mapProviderStatus(transaction.status);
  if (!providerStatus) {
    return {
      outcome: "ignored",
      salaryPaymentId: null,
      status: null,
      created: false,
      ledgerTransactionId: null,
      splitExecutionId: null,
    };
  }

  const amountMinor = transaction.amount;
  const feeMinor = transaction.fee ?? 0;
  if (
    !Number.isSafeInteger(amountMinor) ||
    amountMinor <= 0 ||
    !Number.isSafeInteger(feeMinor) ||
    feeMinor < 0
  ) {
    throw new SalaryCreditError(
      "invalid_credit",
      "Salary credit has an invalid amount or fee.",
    );
  }
  if (!/^[A-Z]{3}$/.test(transaction.currency)) {
    throw new SalaryCreditError(
      "invalid_credit",
      "Salary credit has an invalid currency.",
    );
  }
  if (transaction.currency !== salaryAccount.currency) {
    return {
      outcome: "ignored",
      salaryPaymentId: null,
      status: null,
      created: false,
      ledgerTransactionId: null,
      splitExecutionId: null,
    };
  }
  if (
    transaction.virtualAccountId &&
    salaryAccount.providerAccountId &&
    transaction.virtualAccountId !== salaryAccount.providerAccountId
  ) {
    return {
      outcome: "ignored",
      salaryPaymentId: null,
      status: null,
      created: false,
      ledgerTransactionId: null,
      splitExecutionId: null,
    };
  }

  const feeBearer = resolveFeeBearer(transaction);
  if (providerStatus === "confirmed" && feeBearer === "Organization") {
    if (feeMinor >= amountMinor) {
      throw new SalaryCreditError(
        "invalid_credit",
        "Provider fee must be less than the salary amount.",
      );
    }
  }

  const sender = buildSenderSnapshot(transaction.sender);
  const paidAt = parseTimestamp(transaction.paidAt);
  const now = new Date();

  const result: RecordSalaryCreditResult = await db.transaction(async (tx) => {
    const [profile] = await tx
      .select({ kycStatus: schema.userProfiles.kycStatus })
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, salaryAccount.userId))
      .limit(1);
    const kycApproved = profile?.kycStatus === "approved";

    // KYC gate: confirmed provider funds stay pending (not spendable and no
    // split) until the user is approved.
    const desiredStatus: SalaryPaymentStatus =
      providerStatus === "confirmed" && !kycApproved
        ? "pending"
        : providerStatus;

    const [inserted] = await tx
      .insert(schema.salaryPayments)
      .values({
        userId: salaryAccount.userId,
        salaryAccountId: salaryAccount.id,
        provider: "hepaid",
        providerTransactionId: transaction.id,
        providerReference: transaction.reference,
        amountMinor,
        feeMinor,
        currency: transaction.currency,
        status: desiredStatus,
        sender,
        paidAt,
        confirmedAt: desiredStatus === "confirmed" ? (paidAt ?? now) : null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();

    let payment: SalaryPaymentRecord | undefined = inserted;
    const created = Boolean(inserted);

    if (!payment) {
      const existing = await loadSalaryPayment(
        tx,
        "hepaid",
        transaction.id,
        transaction.reference,
      );
      if (!existing) {
        throw new SalaryCreditError(
          "idempotency_conflict",
          "Salary payment could not be created or replayed.",
        );
      }
      if (
        existing.userId !== salaryAccount.userId ||
        existing.salaryAccountId !== salaryAccount.id
      ) {
        throw new SalaryCreditError(
          "idempotency_conflict",
          "Salary payment belongs to a different salary account.",
        );
      }

      payment = existing;
      if (existing.status === "pending" && desiredStatus !== "pending") {
        const [updated] = await tx
          .update(schema.salaryPayments)
          .set({
            status: desiredStatus,
            confirmedAt:
              desiredStatus === "confirmed"
                ? (existing.confirmedAt ?? paidAt ?? now)
                : existing.confirmedAt,
            paidAt: existing.paidAt ?? paidAt,
            sender: existing.sender ?? sender,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.salaryPayments.id, existing.id),
              eq(schema.salaryPayments.status, "pending"),
            ),
          )
          .returning();
        if (updated) {
          payment = updated;
        } else {
          const reloaded = await loadSalaryPayment(
            tx,
            "hepaid",
            transaction.id,
            transaction.reference,
          );
          if (!reloaded) {
            throw new SalaryCreditError(
              "idempotency_conflict",
              "Salary payment disappeared during update.",
            );
          }
          payment = reloaded;
        }
      }
    }

    if (!payment) {
      throw new SalaryCreditError(
        "idempotency_conflict",
        "Salary payment could not be loaded.",
      );
    }

    let ledgerTransactionId: string | null = null;
    const ledgerReference = `sal:${payment.id}`;

    if (payment.status === "pending" || payment.status === "confirmed") {
      const platform = await ensurePlatformAccounts(tx);
      const userSalaryLedger = await ensureUserSalaryAccount(
        payment.userId,
        tx,
      );
      const entries = buildLedgerEntries(
        payment.amountMinor,
        payment.feeMinor,
        feeBearer,
        platform.platform_cash.id,
        platform.fee_expense.id,
        userSalaryLedger.id,
      );
      const desiredLedgerStatus =
        payment.status === "confirmed" ? "succeeded" : "pending";
      const posted = await postLedgerTransaction(
        {
          reference: ledgerReference,
          idempotencyKey: ledgerReference,
          type: "salary_received",
          status: desiredLedgerStatus,
          userId: payment.userId,
          amountMinor: payment.amountMinor,
          currency: payment.currency,
          description: "Salary received",
          salaryPaymentId: payment.id,
          metadata: {
            provider: payment.provider,
            providerTransactionId: payment.providerTransactionId,
            providerReference: payment.providerReference,
            feeBearer,
            feeMinor: payment.feeMinor,
          },
          entries,
        },
        { tx },
      );
      ledgerTransactionId = posted.transaction.id;

      if (
        payment.status === "confirmed" &&
        posted.transaction.status !== "succeeded"
      ) {
        if (
          posted.transaction.status === "pending" ||
          posted.transaction.status === "processing"
        ) {
          const transitioned = await transitionLedgerTransaction(
            {
              transactionId: posted.transaction.id,
              to: "succeeded",
            },
            { tx },
          );
          ledgerTransactionId = transitioned.transaction.id;
        } else {
          throw new SalaryCreditError(
            "idempotency_conflict",
            "Salary ledger transaction is not in a confirmable state.",
          );
        }
      }
    } else if (payment.status === "failed") {
      const [existingLedger] = await tx
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.reference, ledgerReference))
        .limit(1);
      if (existingLedger) {
        ledgerTransactionId = existingLedger.id;
        if (
          existingLedger.status === "pending" ||
          existingLedger.status === "processing"
        ) {
          const transitioned = await transitionLedgerTransaction(
            {
              transactionId: existingLedger.id,
              to: "failed",
              reason: "provider_failed",
            },
            { tx },
          );
          ledgerTransactionId = transitioned.transaction.id;
        }
      }
    }

    let splitExecutionId: string | null = null;
    if (payment.status === "confirmed") {
      const executionReference = input.adminRunId
        ? `split:admin:${payment.id}`
        : `split:auto:${payment.id}`;
      const [activeRule] = await tx
        .select({ id: schema.splitRules.id })
        .from(schema.splitRules)
        .where(
          and(
            eq(schema.splitRules.userId, payment.userId),
            eq(schema.splitRules.status, "active"),
            isNull(schema.splitRules.deletedAt),
          ),
        )
        .limit(1);

      if (activeRule) {
        const [insertedExecution] = await tx
          .insert(schema.splitExecutions)
          .values({
            userId: payment.userId,
            salaryPaymentId: payment.id,
            adminRunId: input.adminRunId ?? null,
            trigger: input.adminRunId ? "admin" : "automatic",
            reference: executionReference,
            idempotencyKey: executionReference,
            currency: payment.currency,
            sourceAmountMinor: payment.amountMinor,
            status: "pending",
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (insertedExecution) {
          splitExecutionId = insertedExecution.id;
        }
      }

      if (!splitExecutionId) {
        const [existingExecution] = await tx
          .select({ id: schema.splitExecutions.id })
          .from(schema.splitExecutions)
          .where(eq(schema.splitExecutions.reference, executionReference))
          .limit(1);
        splitExecutionId = existingExecution?.id ?? null;
      }
    }

    return {
      outcome: "processed",
      salaryPaymentId: payment.id,
      status: payment.status,
      created,
      ledgerTransactionId,
      splitExecutionId,
    };
  });

  // Automatic split runs after the salary ledger credit has committed. A
  // provider or execution failure must never roll back or fail the salary
  // credit itself; any unfinished execution remains pending for retry.
  if (
    result.outcome === "processed" &&
    result.status === "confirmed" &&
    result.splitExecutionId
  ) {
    try {
      await executeSplitExecution(result.splitExecutionId, {
        db,
        provider: input.provider,
      });
    } catch {
      // Leave the execution pending; reconciliation / retry resumes it.
    }
  }

  if (
    result.outcome === "processed" &&
    result.status === "confirmed" &&
    result.salaryPaymentId
  ) {
    await notifySalaryReceived({
      userId: salaryAccount.userId,
      salaryPaymentId: result.salaryPaymentId,
    });
  }

  return result;
}

async function fetchVerifiedCredit(
  provider: HePaidProvider,
  account: SalaryAccountRecord,
  webhookTransaction: HePaidTransaction,
): Promise<HePaidTransaction> {
  try {
    const page = await provider.listVirtualAccountTransactions(
      account.providerReference,
      { page: 1, pageSize: 100 },
    );
    const match =
      page.items.find((item) => item.id === webhookTransaction.id) ??
      page.items.find(
        (item) => item.reference === webhookTransaction.reference,
      );
    if (match) return match;
  } catch (error) {
    if (!(error instanceof HePaidError && error.code === "not_found")) {
      throw error;
    }
  }

  const verified = await provider.verifyTransaction(
    webhookTransaction.reference,
    `salary-credit-verify:${webhookTransaction.id}:${randomUUID()}`,
  );
  if (
    verified.id !== webhookTransaction.id &&
    verified.reference !== webhookTransaction.reference
  ) {
    throw new SalaryCreditError(
      "credit_not_found",
      "Provider returned a different transaction.",
    );
  }
  return verified;
}

/**
 * Handle a `virtual_account.credited` webhook event. Only credits to a known
 * salary account are recorded; all other virtual-account credits are ignored.
 * The credit is re-read from the provider before recording so funds are never
 * marked available from an unverified payload.
 */
export async function processSalaryCreditWebhookEvent(
  event: { data: Record<string, unknown> },
  options: { provider?: HePaidProvider; db?: Database } = {},
): Promise<"processed" | "ignored"> {
  const credit = parseHePaidVirtualAccountCredit(event.data);
  if (!credit) return "ignored";

  const db = options.db ?? getDb();
  const account = await findSalaryAccountForCredit(db, credit.virtualAccount);
  if (!account) return "ignored";
  if (
    account.providerAccountId &&
    credit.virtualAccount.id !== account.providerAccountId
  ) {
    return "ignored";
  }

  const provider = options.provider ?? getHePaidProvider();
  let verified: HePaidTransaction;
  try {
    verified = await fetchVerifiedCredit(provider, account, credit.transaction);
  } catch (error) {
    if (error instanceof HePaidError && error.code === "not_found") {
      throw new SalaryCreditError(
        "credit_not_found",
        "Salary credit could not be verified with the provider.",
      );
    }
    throw error;
  }

  if (
    verified.virtualAccountId &&
    account.providerAccountId &&
    verified.virtualAccountId !== account.providerAccountId
  ) {
    return "ignored";
  }

  const result = await recordSalaryCredit({
    transaction: verified,
    salaryAccount: account,
    source: "webhook",
    db,
    provider,
  });
  return result.outcome;
}

/**
 * Reconcile a salary account by listing provider credits and recording any
 * credits missing from our ledger. Safe to run repeatedly.
 */
export async function reconcileSalaryAccountCredits(
  salaryAccountId: string,
  options: ReconcileSalaryAccountCreditsOptions = {},
): Promise<ReconcileSalaryAccountCreditsResult> {
  const db = options.db ?? getDb();
  const [account] = await db
    .select()
    .from(schema.salaryAccounts)
    .where(eq(schema.salaryAccounts.id, salaryAccountId))
    .limit(1);
  if (!account) {
    throw new SalaryCreditError(
      "salary_account_not_found",
      "Salary account not found.",
    );
  }

  const provider = options.provider ?? getHePaidProvider();
  const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 100));
  const maxPages = Math.min(100, Math.max(1, options.maxPages ?? 20));

  let scanned = 0;
  let processed = 0;
  let ignored = 0;
  let createdPayments = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    const result = await provider.listVirtualAccountTransactions(
      account.providerReference,
      { page, pageSize },
    );
    if (result.items.length === 0) break;

    for (const transaction of result.items) {
      scanned += 1;
      if (
        transaction.virtualAccountId &&
        account.providerAccountId &&
        transaction.virtualAccountId !== account.providerAccountId
      ) {
        ignored += 1;
        continue;
      }
      const outcome = await recordSalaryCredit({
        transaction,
        salaryAccount: account,
        source: "reconcile",
        db,
        provider,
      });
      if (outcome.outcome === "processed") processed += 1;
      else ignored += 1;
      if (outcome.created) createdPayments += 1;
    }

    if (result.items.length < pageSize) break;
    if (
      result.totalCount !== undefined &&
      page * pageSize >= result.totalCount
    ) {
      break;
    }
  }

  return {
    salaryAccountId: account.id,
    scanned,
    processed,
    ignored,
    createdPayments,
  };
}

/**
 * Reconcile pending salary payments by asking HePaid to verify each provider
 * transaction reference. Confirmed credits are posted/transitioned exactly
 * once; still-pending and failed credits update their local state.
 */
export async function reconcilePendingSalaryPayments(
  options: ReconcilePendingSalaryPaymentsOptions = {},
): Promise<ReconcilePendingSalaryPaymentsResult> {
  const db = options.db ?? getDb();
  const provider = options.provider ?? getHePaidProvider();
  const limit = Math.min(200, Math.max(1, options.limit ?? 50));

  const pending = await db
    .select()
    .from(schema.salaryPayments)
    .where(eq(schema.salaryPayments.status, "pending"))
    .orderBy(
      asc(schema.salaryPayments.createdAt),
      asc(schema.salaryPayments.id),
    )
    .limit(limit);

  let confirmed = 0;
  let stillPending = 0;
  let failed = 0;
  let ignored = 0;

  for (const payment of pending) {
    const [account] = await db
      .select()
      .from(schema.salaryAccounts)
      .where(eq(schema.salaryAccounts.id, payment.salaryAccountId))
      .limit(1);
    if (!account) {
      ignored += 1;
      continue;
    }

    let verified: HePaidTransaction;
    try {
      verified = await provider.verifyTransaction(
        payment.providerReference,
        `salary-reconcile:${payment.id}:${randomUUID()}`,
      );
    } catch (error) {
      if (error instanceof HePaidError && error.code === "not_found") {
        ignored += 1;
        continue;
      }
      throw error;
    }

    if (
      verified.id !== payment.providerTransactionId &&
      verified.reference !== payment.providerReference
    ) {
      ignored += 1;
      continue;
    }
    if (
      verified.virtualAccountId &&
      account.providerAccountId &&
      verified.virtualAccountId !== account.providerAccountId
    ) {
      ignored += 1;
      continue;
    }

    const outcome = await recordSalaryCredit({
      transaction: verified,
      salaryAccount: account,
      source: "reconcile",
      db,
      provider,
    });
    if (outcome.status === "confirmed") confirmed += 1;
    else if (outcome.status === "pending") stillPending += 1;
    else if (outcome.status === "failed") failed += 1;
    else ignored += 1;
  }

  return {
    scanned: pending.length,
    confirmed,
    stillPending,
    failed,
    ignored,
  };
}
