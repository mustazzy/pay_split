import "server-only";
import { createHash, randomUUID } from "node:crypto";
import {
  and,
  asc,
  eq,
  inArray,
  isNull,
  sql,
} from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import type { HePaidProvider } from "@/lib/hepaid/provider";
import { KycEligibilityError, requireEligibleFinancialUser } from "@/lib/kyc/eligibility";
import {
  ensureUserSalaryAccount,
  ensureWalletAccount,
} from "@/lib/ledger/accounts";
import { getAvailableBalance } from "@/lib/ledger/balances";
import {
  userSalaryAccountCode,
} from "@/lib/ledger/constants";
import { postLedgerTransaction } from "@/lib/ledger/posting";
import { notifySplitSummaryForExecution } from "@/lib/notifications/service";
import { writeAuditLog } from "@/lib/security/audit";
import { TransferError } from "@/lib/transfers/errors";
import {
  failTransferForAllocation,
  reserveTransferForAllocationInTx,
  submitReservedTransferForAllocation,
} from "@/lib/transfers/service";
import { SplitExecutionError } from "./errors";
import {
  planSplit,
  type SplitPlan,
  type SplitPlanAllocation,
  type SplitPlannerRule,
} from "./planner";
import {
  recomputeSplitExecutionStatus,
} from "./status";
import type { RunSplitNowRequestBody } from "./validation";
import type { SplitAllocationView, SplitExecutionView } from "./view-types";

export type { SplitAllocationView, SplitExecutionView } from "./view-types";

type SplitExecutionRow = typeof schema.splitExecutions.$inferSelect;
type SplitAllocationRow = typeof schema.splitAllocations.$inferSelect;
type WalletRow = typeof schema.wallets.$inferSelect;
type BeneficiaryRow = typeof schema.beneficiaries.$inferSelect;
type SplitTx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type SplitExecutor = Pick<Database, "select">;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;
const SPLIT_RUN_LOCK_NAMESPACE = 7146;
const TERMINAL_ALLOCATION_STATUSES = new Set([
  "succeeded",
  "failed",
  "skipped",
  "reversed",
]);

export type ManualSplitBlocker = "NO_ACTIVE_RULES" | "NO_AVAILABLE_FUNDS";

export interface ManualSplitPreviewView {
  canRun: boolean;
  requiresConfirmation: true;
  blockers: ManualSplitBlocker[];
  message: string | null;
  currency: string;
  baseAmountMinor: number;
  poolMinor: number;
  availableBalanceMinor: number;
  totalRequestedMinor: number;
  totalAllocatedMinor: number;
  allocatedWalletMinor: number;
  allocatedBeneficiaryMinor: number;
  skippedMinor: number;
  remainderMinor: number;
  allocations: SplitPlanAllocation[];
  reviewToken: string | null;
  generatedAt: string;
}

export interface RunSplitNowResult {
  created: boolean;
  execution: SplitExecutionView;
}

export interface SplitServiceOptions {
  db?: Database;
  provider?: HePaidProvider;
}

export interface RunSplitNowInput extends RunSplitNowRequestBody {
  userId: string;
  idempotencyKey: string | null | undefined;
}

interface ActiveRuleBundle {
  rules: SplitPlannerRule[];
  wallets: Map<string, WalletRow>;
  beneficiaries: Map<string, BeneficiaryRow>;
}

function assertUserId(userId: string): void {
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new SplitExecutionError(
      400,
      "VALIDATION_ERROR",
      "A user id is required.",
    );
  }
}

function assertExecutionId(executionId: string): void {
  if (typeof executionId !== "string" || !UUID_RE.test(executionId)) {
    throw new SplitExecutionError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { executionId: "Enter a valid split execution id." },
    );
  }
}

function normalizeIdempotencyKey(value: string | null | undefined): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new SplitExecutionError(
      400,
      "IDEMPOTENCY_KEY_REQUIRED",
      "An Idempotency-Key header is required.",
      { idempotencyKey: "Provide a unique Idempotency-Key header." },
    );
  }
  const key = value.trim();
  if (
    key.length > MAX_IDEMPOTENCY_KEY_LENGTH ||
    /[\s\u0000-\u001f\u007f]/.test(key)
  ) {
    throw new SplitExecutionError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      {
        idempotencyKey:
          "Use 1-200 characters without spaces or control characters.",
      },
    );
  }
  return key;
}

function assertSafeMinorAmount(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new SplitExecutionError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { [field]: "Enter a whole number of kobo, zero or greater." },
    );
  }
}

function toAllocationView(row: SplitAllocationRow): SplitAllocationView {
  return {
    id: row.id,
    executionId: row.executionId,
    ruleId: row.ruleId,
    idempotencyRef: row.idempotencyRef,
    ruleName: row.ruleName,
    destinationType: row.destinationType,
    destinationId: row.destinationId,
    destinationName: row.destinationName,
    method: row.method,
    value: row.value,
    priority: row.priority,
    requestedMinor: row.requestedMinor,
    availableBeforeMinor: row.availableBeforeMinor,
    allocatedMinor: row.allocatedMinor,
    status: row.status,
    skipReason: row.skipReason,
    reason: row.reason,
    ledgerTransactionId: row.ledgerTransactionId,
    transferId: row.transferId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toExecutionView(
  execution: SplitExecutionRow,
  allocations: SplitAllocationRow[],
): SplitExecutionView {
  return {
    id: execution.id,
    userId: execution.userId,
    salaryPaymentId: execution.salaryPaymentId,
    adminRunId: execution.adminRunId,
    trigger: execution.trigger,
    reference: execution.reference,
    idempotencyKey: execution.idempotencyKey,
    currency: execution.currency,
    sourceAmountMinor: execution.sourceAmountMinor,
    allocatedWalletMinor: execution.allocatedWalletMinor,
    allocatedBeneficiaryMinor: execution.allocatedBeneficiaryMinor,
    skippedMinor: execution.skippedMinor,
    pendingMinor: execution.pendingMinor,
    remainderMinor: execution.remainderMinor,
    status: execution.status,
    failureReason: execution.failureReason,
    createdAt: execution.createdAt.toISOString(),
    completedAt: execution.completedAt?.toISOString() ?? null,
    updatedAt: execution.updatedAt.toISOString(),
    allocations: allocations.map(toAllocationView),
  };
}

/**
 * Load active rules in deterministic execution order together with their live
 * destination rows. The planner gets snapshotted names; execution keeps the
 * full destination rows for ledger/transfer creation.
 */
async function loadActiveRules(
  executor: SplitExecutor,
  userId: string,
): Promise<ActiveRuleBundle> {
  const ruleRows = await executor
    .select()
    .from(schema.splitRules)
    .where(
      and(
        eq(schema.splitRules.userId, userId),
        eq(schema.splitRules.status, "active"),
        isNull(schema.splitRules.deletedAt),
      ),
    )
    .orderBy(
      asc(schema.splitRules.priority),
      asc(schema.splitRules.createdAt),
      asc(schema.splitRules.id),
    );

  const walletIds = ruleRows
    .filter((rule) => rule.destinationType === "wallet" && rule.walletId)
    .map((rule) => rule.walletId as string);
  const beneficiaryIds = ruleRows
    .filter(
      (rule) => rule.destinationType === "beneficiary" && rule.beneficiaryId,
    )
    .map((rule) => rule.beneficiaryId as string);

  const walletRows =
    walletIds.length > 0
      ? await executor
          .select()
          .from(schema.wallets)
          .where(
            and(
              eq(schema.wallets.userId, userId),
              inArray(schema.wallets.id, walletIds),
              isNull(schema.wallets.deletedAt),
            ),
          )
      : [];
  const beneficiaryRows =
    beneficiaryIds.length > 0
      ? await executor
          .select()
          .from(schema.beneficiaries)
          .where(
            and(
              eq(schema.beneficiaries.userId, userId),
              inArray(schema.beneficiaries.id, beneficiaryIds),
              isNull(schema.beneficiaries.deletedAt),
            ),
          )
      : [];

  const wallets = new Map(walletRows.map((wallet) => [wallet.id, wallet]));
  const beneficiaries = new Map(
    beneficiaryRows.map((beneficiary) => [beneficiary.id, beneficiary]),
  );

  const rules: SplitPlannerRule[] = ruleRows.map((rule) => {
    if (rule.destinationType === "wallet") {
      const wallet = rule.walletId ? wallets.get(rule.walletId) : undefined;
      if (!wallet) {
        throw new SplitExecutionError(
          409,
          "DESTINATION_UNAVAILABLE",
          "A split rule points to a wallet that is no longer available.",
        );
      }
      return {
        id: rule.id,
        name: rule.name,
        destinationType: "wallet",
        destinationId: wallet.id,
        destinationName: wallet.name,
        method: rule.method,
        value: rule.value,
        priority: rule.priority,
        createdAt: rule.createdAt,
      };
    }
    const beneficiary = rule.beneficiaryId
      ? beneficiaries.get(rule.beneficiaryId)
      : undefined;
    if (!beneficiary) {
      throw new SplitExecutionError(
        409,
        "DESTINATION_UNAVAILABLE",
        "A split rule points to a beneficiary that is no longer available.",
      );
    }
    return {
      id: rule.id,
      name: rule.name,
      destinationType: "beneficiary",
      destinationId: beneficiary.id,
      destinationName: beneficiary.name,
      method: rule.method,
      value: rule.value,
      priority: rule.priority,
      createdAt: rule.createdAt,
    };
  });

  return { rules, wallets, beneficiaries };
}

function buildReviewToken(
  userId: string,
  currency: string,
  plan: SplitPlan,
): string {
  const payload = {
    userId,
    currency,
    baseAmountMinor: plan.baseAmountMinor,
    poolMinor: plan.poolMinor,
    totalRequestedMinor: plan.totalRequestedMinor,
    totalAllocatedMinor: plan.totalAllocatedMinor,
    remainderMinor: plan.remainderMinor,
    allocations: plan.allocations.map((allocation) => ({
      ruleId: allocation.ruleId,
      ruleName: allocation.ruleName,
      destinationType: allocation.destinationType,
      destinationId: allocation.destinationId,
      destinationName: allocation.destinationName,
      method: allocation.method,
      value: allocation.value,
      priority: allocation.priority,
      requestedMinor: allocation.requestedMinor,
      availableBeforeMinor: allocation.availableBeforeMinor,
      allocatedMinor: allocation.allocatedMinor,
      status: allocation.status,
      skipReason: allocation.skipReason,
    })),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

interface ManualPlanEvaluation {
  currency: string;
  availableBalanceMinor: number;
  plan: SplitPlan;
  bundle: ActiveRuleBundle;
  blockers: ManualSplitBlocker[];
  reviewToken: string | null;
}

async function evaluateManualPlan(
  tx: SplitTx,
  userId: string,
  options: { lockSalary: boolean },
): Promise<ManualPlanEvaluation> {
  const salaryCode = userSalaryAccountCode(userId);
  const salaryQuery = tx
    .select()
    .from(schema.ledgerAccounts)
    .where(eq(schema.ledgerAccounts.code, salaryCode))
    .limit(1);
  const [salaryAccount] = options.lockSalary
    ? await salaryQuery.for("update")
    : await salaryQuery;

  const availableRaw = salaryAccount
    ? await getAvailableBalance(salaryAccount.id, tx)
    : 0;
  const availableBalanceMinor = Math.max(0, availableRaw);
  const currency = salaryAccount?.currency ?? "NGN";
  const bundle = await loadActiveRules(tx, userId);
  const plan = planSplit(
    availableBalanceMinor,
    availableBalanceMinor,
    bundle.rules,
  );

  const blockers: ManualSplitBlocker[] = [];
  if (bundle.rules.length === 0) blockers.push("NO_ACTIVE_RULES");
  if (availableBalanceMinor <= 0) blockers.push("NO_AVAILABLE_FUNDS");
  const canRun = blockers.length === 0;

  return {
    currency,
    availableBalanceMinor,
    plan,
    bundle,
    blockers,
    reviewToken: canRun ? buildReviewToken(userId, currency, plan) : null,
  };
}

/**
 * Preview a manual Run Now. Uses only the currently available (posted minus
 * pending holds) balance in the user's salary account and active rules. The
 * returned review token binds the confirmation request to this exact plan.
 */
export async function previewManualSplit(
  userId: string,
): Promise<ManualSplitPreviewView> {
  assertUserId(userId);
  const db = getDb();

  const evaluation = await db.transaction((tx) =>
    evaluateManualPlan(tx, userId, { lockSalary: false }),
  );

  let message: string | null = null;
  if (evaluation.blockers.includes("NO_ACTIVE_RULES")) {
    message = "Add and activate a split rule to run a manual split.";
  } else if (evaluation.blockers.includes("NO_AVAILABLE_FUNDS")) {
    message = "There are no available unallocated funds in your salary account.";
  }

  return {
    canRun: evaluation.blockers.length === 0,
    requiresConfirmation: true,
    blockers: evaluation.blockers,
    message,
    currency: evaluation.currency,
    baseAmountMinor: evaluation.plan.baseAmountMinor,
    poolMinor: evaluation.plan.poolMinor,
    availableBalanceMinor: evaluation.availableBalanceMinor,
    totalRequestedMinor: evaluation.plan.totalRequestedMinor,
    totalAllocatedMinor: evaluation.plan.totalAllocatedMinor,
    allocatedWalletMinor: evaluation.plan.allocatedWalletMinor,
    allocatedBeneficiaryMinor: evaluation.plan.allocatedBeneficiaryMinor,
    skippedMinor: evaluation.plan.skippedMinor,
    remainderMinor: evaluation.plan.remainderMinor,
    allocations: evaluation.plan.allocations,
    reviewToken: evaluation.reviewToken,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Materialize a split plan inside a transaction: snapshot every rule,
 * immediately post wallet allocations to the ledger, and reserve beneficiary
 * allocations with pending ledger holds plus deterministic transfer rows.
 * Provider transfer submission happens after commit.
 */
async function materializePlanInTx(
  tx: SplitTx,
  input: {
    execution: SplitExecutionRow;
    plan: SplitPlan;
    beneficiaries: Map<string, BeneficiaryRow>;
    now: Date;
  },
): Promise<void> {
  const { execution, plan, beneficiaries, now } = input;
  const salaryAccount = await ensureUserSalaryAccount(execution.userId, tx);
  await tx
    .select()
    .from(schema.ledgerAccounts)
    .where(eq(schema.ledgerAccounts.id, salaryAccount.id))
    .limit(1)
    .for("update");

  for (const planned of plan.allocations) {
    const allocationId = randomUUID();
    const isPlanned = planned.status === "planned";
    const [inserted] = await tx
      .insert(schema.splitAllocations)
      .values({
        id: allocationId,
        executionId: execution.id,
        ruleId: planned.ruleId,
        idempotencyRef: `alloc:${execution.id}:${planned.ruleId}`,
        ruleName: planned.ruleName,
        destinationType: planned.destinationType,
        destinationId: planned.destinationId,
        destinationName: planned.destinationName,
        method: planned.method,
        value: planned.value,
        priority: planned.priority,
        requestedMinor: planned.requestedMinor,
        availableBeforeMinor: planned.availableBeforeMinor,
        allocatedMinor: isPlanned ? planned.allocatedMinor : 0,
        status: isPlanned ? "pending" : "skipped",
        skipReason: planned.skipReason,
        reason: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!inserted) {
      throw new SplitExecutionError(
        500,
        "ALLOCATION_CREATE_FAILED",
        "The split allocation could not be created.",
      );
    }
    if (!isPlanned) continue;

    if (planned.destinationType === "wallet") {
      const walletAccount = await ensureWalletAccount(
        planned.destinationId,
        tx,
      );
      const reference = `ltx:alloc:${allocationId}`;
      const posted = await postLedgerTransaction(
        {
          reference,
          idempotencyKey: reference,
          type: "wallet_allocation",
          status: "succeeded",
          userId: execution.userId,
          amountMinor: planned.allocatedMinor,
          currency: execution.currency,
          description: `Split allocation to ${planned.destinationName}`.slice(
            0,
            200,
          ),
          splitExecutionId: execution.id,
          splitAllocationId: allocationId,
          metadata: {
            executionId: execution.id,
            allocationId,
            ruleId: planned.ruleId,
            walletId: planned.destinationId,
          },
          entries: [
            {
              accountId: salaryAccount.id,
              direction: "debit",
              amountMinor: planned.allocatedMinor,
            },
            {
              accountId: walletAccount.id,
              direction: "credit",
              amountMinor: planned.allocatedMinor,
            },
          ],
        },
        { tx },
      );
      await tx
        .update(schema.splitAllocations)
        .set({
          status: "succeeded",
          ledgerTransactionId: posted.transaction.id,
          reason: null,
          updatedAt: now,
        })
        .where(eq(schema.splitAllocations.id, allocationId));
      continue;
    }

    const beneficiary = beneficiaries.get(planned.destinationId);
    if (!beneficiary) {
      throw new SplitExecutionError(
        409,
        "DESTINATION_UNAVAILABLE",
        "This beneficiary is no longer available for transfers.",
      );
    }
    await reserveTransferForAllocationInTx(
      tx,
      inserted,
      execution,
      beneficiary,
      { now },
    );
  }

  await recomputeSplitExecutionStatus(tx, execution.id, { now });
}

function safeFailureReason(error: unknown): string {
  if (error instanceof TransferError) {
    return error.code.toLowerCase().slice(0, 64);
  }
  if (error instanceof KycEligibilityError) {
    return error.code.toLowerCase().slice(0, 64);
  }
  return "transfer_rejected";
}

async function markAllocationFailed(
  db: Database,
  allocationId: string,
  reason: string,
): Promise<void> {
  const failedTransfer = await failTransferForAllocation(allocationId, reason, {
    db,
  });
  if (failedTransfer) return;

  await db.transaction(async (tx) => {
    const [allocation] = await tx
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.id, allocationId))
      .limit(1)
      .for("update");
    if (!allocation || TERMINAL_ALLOCATION_STATUSES.has(allocation.status)) {
      return;
    }
    const now = new Date();
    await tx
      .update(schema.splitAllocations)
      .set({ status: "failed", reason, updatedAt: now })
      .where(eq(schema.splitAllocations.id, allocationId));
    await recomputeSplitExecutionStatus(tx, allocation.executionId, { now });
  });
}

/**
 * Submit every non-terminal beneficiary allocation of an execution to the
 * provider. Safe to resume after a crash or retry: transfers already reserved
 * are submitted idempotently and settled/uncertain ones are reconciled.
 */
async function processPendingTransfersForExecution(
  executionId: string,
  options: { db: Database; provider?: HePaidProvider },
): Promise<void> {
  const rows = await options.db
    .select({
      id: schema.splitAllocations.id,
      status: schema.splitAllocations.status,
      destinationType: schema.splitAllocations.destinationType,
      allocatedMinor: schema.splitAllocations.allocatedMinor,
    })
    .from(schema.splitAllocations)
    .where(eq(schema.splitAllocations.executionId, executionId))
    .orderBy(
      asc(schema.splitAllocations.priority),
      asc(schema.splitAllocations.createdAt),
      asc(schema.splitAllocations.id),
    );

  for (const row of rows) {
    if (
      row.destinationType !== "beneficiary" ||
      row.allocatedMinor <= 0 ||
      TERMINAL_ALLOCATION_STATUSES.has(row.status)
    ) {
      continue;
    }
    try {
      await submitReservedTransferForAllocation(row.id, {
        db: options.db,
        provider: options.provider,
      });
    } catch (error) {
      if (
        error instanceof TransferError ||
        error instanceof KycEligibilityError
      ) {
        await markAllocationFailed(
          options.db,
          row.id,
          safeFailureReason(error),
        );
        continue;
      }
      throw error;
    }
  }
}

export async function getSplitExecutionView(
  executionId: string,
  options: { db?: Database; userId?: string } = {},
): Promise<SplitExecutionView> {
  assertExecutionId(executionId);
  const db = options.db ?? getDb();
  const filters = [eq(schema.splitExecutions.id, executionId)];
  if (options.userId) {
    filters.push(eq(schema.splitExecutions.userId, options.userId));
  }
  const [execution] = await db
    .select()
    .from(schema.splitExecutions)
    .where(and(...filters))
    .limit(1);
  if (!execution) {
    throw new SplitExecutionError(
      404,
      "EXECUTION_NOT_FOUND",
      "Split execution not found.",
    );
  }
  const allocations = await db
    .select()
    .from(schema.splitAllocations)
    .where(eq(schema.splitAllocations.executionId, execution.id))
    .orderBy(
      asc(schema.splitAllocations.priority),
      asc(schema.splitAllocations.createdAt),
      asc(schema.splitAllocations.id),
    );
  return toExecutionView(execution, allocations);
}

/**
 * Automatic/admin split execution for an existing pending execution row.
 * Idempotent: the first call snapshots rules, allocates funds, posts wallet
 * ledger entries and reserves beneficiary holds; retries resume only pending
 * provider submissions. One salary payment can never be allocated twice.
 */
export async function executeSplitExecution(
  executionId: string,
  options: SplitServiceOptions = {},
): Promise<SplitExecutionView> {
  assertExecutionId(executionId);
  const db = options.db ?? getDb();

  await db.transaction(async (tx) => {
    const [initial] = await tx
      .select({
        id: schema.splitExecutions.id,
        userId: schema.splitExecutions.userId,
      })
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.id, executionId))
      .limit(1);
    if (!initial) {
      throw new SplitExecutionError(
        404,
        "EXECUTION_NOT_FOUND",
        "Split execution not found.",
      );
    }

    // Serialise automatic execution with manual Run Now for the same user.
    await tx.execute(sql`
      select pg_advisory_xact_lock(
        ${SPLIT_RUN_LOCK_NAMESPACE}::int,
        hashtext(${initial.userId})::int
      )
    `);

    const [execution] = await tx
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.id, executionId))
      .limit(1)
      .for("update");
    if (!execution) {
      throw new SplitExecutionError(
        404,
        "EXECUTION_NOT_FOUND",
        "Split execution not found.",
      );
    }

    const [existingAllocation] = await tx
      .select({ id: schema.splitAllocations.id })
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.executionId, execution.id))
      .limit(1);
    if (existingAllocation) {
      // Already planned; post-provider recovery happens after this lock.
      return;
    }

    if (execution.status !== "pending" && execution.status !== "processing") {
      return;
    }

    if (execution.salaryPaymentId) {
      const [payment] = await tx
        .select({
          status: schema.salaryPayments.status,
          userId: schema.salaryPayments.userId,
        })
        .from(schema.salaryPayments)
        .where(eq(schema.salaryPayments.id, execution.salaryPaymentId))
        .limit(1);
      if (!payment || payment.status !== "confirmed") {
        return;
      }
    }

    const salaryAccount = await ensureUserSalaryAccount(execution.userId, tx);
    await tx
      .select()
      .from(schema.ledgerAccounts)
      .where(eq(schema.ledgerAccounts.id, salaryAccount.id))
      .limit(1)
      .for("update");
    const available = Math.max(
      0,
      await getAvailableBalance(salaryAccount.id, tx),
    );
    const baseAmountMinor = execution.sourceAmountMinor;
    const poolMinor = Math.min(baseAmountMinor, available);
    const bundle = await loadActiveRules(tx, execution.userId);
    const now = new Date();

    if (bundle.rules.length === 0) {
      await tx
        .update(schema.splitExecutions)
        .set({
          status: "failed",
          failureReason: "no_active_rules",
          completedAt: now,
          updatedAt: now,
        })
        .where(eq(schema.splitExecutions.id, execution.id));
      return;
    }

    const plan = planSplit(baseAmountMinor, poolMinor, bundle.rules);
    await tx
      .update(schema.splitExecutions)
      .set({ status: "processing", updatedAt: now })
      .where(eq(schema.splitExecutions.id, execution.id));

    await materializePlanInTx(tx, {
      execution: { ...execution, status: "processing", updatedAt: now },
      plan,
      beneficiaries: bundle.beneficiaries,
      now,
    });
  });

  await processPendingTransfersForExecution(executionId, {
    db,
    provider: options.provider,
  });
  const view = await getSplitExecutionView(executionId, { db });
  await notifySplitSummaryForExecution(executionId);
  return view;
}

/**
 * Manual Run Now: preview -> explicit confirmation -> one manual execution.
 *
 * - Requires approved KYC and an Idempotency-Key scoped as
 *   `manual:{userId}:{clientKey}`; repeats return the original execution.
 * - Uses only currently available unallocated salary funds (posted minus
 *   pending holds), never the source salary amount of another execution.
 * - Confirmation must carry the fresh plan's review token and expected pool /
 *   allocated totals; stale previews are rejected with 409.
 * - A per-user `pg_try_advisory_xact_lock` rejects concurrent split runs with
 *   409 `SPLIT_RUN_IN_PROGRESS` instead of ever double-allocating.
 */
export async function runSplitNow(
  input: RunSplitNowInput,
  options: SplitServiceOptions = {},
): Promise<RunSplitNowResult> {
  assertUserId(input.userId);
  if (input.confirm !== true) {
    throw new SplitExecutionError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { confirm: "Confirm the reviewed split plan to run it." },
    );
  }
  if (
    typeof input.reviewToken !== "string" ||
    input.reviewToken.trim().length === 0
  ) {
    throw new SplitExecutionError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { reviewToken: "Review the split plan before running it." },
    );
  }
  assertSafeMinorAmount(input.expectedPoolMinor, "expectedPoolMinor");
  assertSafeMinorAmount(
    input.expectedTotalAllocatedMinor,
    "expectedTotalAllocatedMinor",
  );
  const clientKey = normalizeIdempotencyKey(input.idempotencyKey);
  await requireEligibleFinancialUser(input.userId);

  const db = options.db ?? getDb();
  const scopedKey = `manual:${input.userId}:${clientKey}`;

  const phaseA = await db.transaction(async (tx) => {
    const lockRows = await tx.execute(sql`
      select pg_try_advisory_xact_lock(
        ${SPLIT_RUN_LOCK_NAMESPACE}::int,
        hashtext(${input.userId})::int
      ) as acquired
    `);
    const lockRow = (Array.isArray(lockRows) ? lockRows[0] : undefined) as
      | { acquired?: boolean | string }
      | undefined;
    const acquired =
      lockRow?.acquired === true ||
      lockRow?.acquired === "t" ||
      lockRow?.acquired === "true";
    if (!acquired) {
      throw new SplitExecutionError(
        409,
        "SPLIT_RUN_IN_PROGRESS",
        "Another split run is already in progress. Please try again in a moment.",
      );
    }

    const [existing] = await tx
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.idempotencyKey, scopedKey))
      .limit(1);
    if (existing) {
      if (
        existing.userId !== input.userId ||
        existing.trigger !== "manual" ||
        existing.sourceAmountMinor !== input.expectedPoolMinor
      ) {
        throw new SplitExecutionError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "This Idempotency-Key was already used for a different request.",
        );
      }
      const existingAllocations = await tx
        .select({ allocatedMinor: schema.splitAllocations.allocatedMinor })
        .from(schema.splitAllocations)
        .where(eq(schema.splitAllocations.executionId, existing.id));
      const existingTotalAllocated = existingAllocations.reduce(
        (sum, allocation) => sum + allocation.allocatedMinor,
        0,
      );
      if (existingTotalAllocated !== input.expectedTotalAllocatedMinor) {
        throw new SplitExecutionError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "This Idempotency-Key was already used for a different request.",
        );
      }
      return { executionId: existing.id, created: false };
    }

    const evaluation = await evaluateManualPlan(tx, input.userId, {
      lockSalary: true,
    });
    if (evaluation.blockers.includes("NO_ACTIVE_RULES")) {
      throw new SplitExecutionError(
        409,
        "NO_ACTIVE_RULES",
        "Add and activate a split rule before running a split.",
      );
    }
    if (evaluation.blockers.includes("NO_AVAILABLE_FUNDS")) {
      throw new SplitExecutionError(
        409,
        "NO_AVAILABLE_FUNDS",
        "There are no available unallocated funds in your salary account.",
      );
    }

    const freshToken = evaluation.reviewToken;
    if (
      !freshToken ||
      input.reviewToken.trim() !== freshToken ||
      input.expectedPoolMinor !== evaluation.plan.poolMinor ||
      input.expectedTotalAllocatedMinor !== evaluation.plan.totalAllocatedMinor
    ) {
      throw new SplitExecutionError(
        409,
        "SPLIT_REVIEW_STALE",
        "The split plan changed since you reviewed it. Review the updated amounts and confirm again.",
      );
    }

    const executionId = randomUUID();
    const reference = `split:manual:${executionId}`;
    const now = new Date();
    const [execution] = await tx
      .insert(schema.splitExecutions)
      .values({
        id: executionId,
        userId: input.userId,
        salaryPaymentId: null,
        trigger: "manual",
        reference,
        idempotencyKey: scopedKey,
        currency: evaluation.currency,
        sourceAmountMinor: evaluation.plan.baseAmountMinor,
        status: "pending",
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!execution) {
      throw new SplitExecutionError(
        500,
        "EXECUTION_CREATE_FAILED",
        "The split execution could not be created.",
      );
    }

    await materializePlanInTx(tx, {
      execution,
      plan: evaluation.plan,
      beneficiaries: evaluation.bundle.beneficiaries,
      now,
    });

    await writeAuditLog(tx, {
      actorType: "user",
      actorId: input.userId,
      action: "split.manual_executed",
      entityType: "split_execution",
      entityId: executionId,
      metadata: {
        reference,
        poolMinor: evaluation.plan.poolMinor,
        totalAllocatedMinor: evaluation.plan.totalAllocatedMinor,
        remainderMinor: evaluation.plan.remainderMinor,
        allocationCount: evaluation.plan.allocations.length,
      },
    });

    return { executionId, created: true };
  });

  await processPendingTransfersForExecution(phaseA.executionId, {
    db,
    provider: options.provider,
  });
  const execution = await getSplitExecutionView(phaseA.executionId, { db });
  await notifySplitSummaryForExecution(phaseA.executionId);
  return { created: phaseA.created, execution };
}
