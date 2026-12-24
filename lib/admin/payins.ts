import "server-only";
import { randomUUID } from "node:crypto";
import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import type { HePaidProvider } from "@/lib/hepaid/provider";
import type { HePaidTransaction } from "@/lib/hepaid/transactions";
import { recordSalaryCredit } from "@/lib/salary-payments/service";
import { writeAuditLog } from "@/lib/security/audit";
import { getSplitExecutionDetail } from "@/lib/splits/history";
import { planSplit, type SplitPlannerRule } from "@/lib/splits/planner";
import { getAdminSalaryTransactionDetail } from "./transactions";
import { derivePayInEligibility } from "./eligibility";
import type {
  AdminPayInPreviewView,
  AdminPayInRulePreview,
  AdminRunDetailView,
  AdminRunListView,
  AdminRunSummaryView,
} from "./view-types";

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

export class AdminPayInError extends Error {
  constructor(
    public readonly status: 400 | 404 | 409 | 422 | 502,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "AdminPayInError";
  }
}

export interface CreateAdminPayInInput {
  adminUserId: string;
  userId: string;
  amountMinor: number;
  idempotencyKey?: string | null;
  provider?: HePaidProvider;
}

export interface CreateAdminPayInResult {
  created: boolean;
  run: AdminRunDetailView;
}

export interface ListAdminRunsQuery {
  q?: string;
  status?:
    | "all"
    | "pending"
    | "confirmed"
    | "split_pending"
    | "completed"
    | "failed";
  limit?: number;
  offset?: number;
}

function normalizeLimit(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.trunc(value)));
}

function normalizeOffset(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.trunc(value));
}

function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function normalizeIdempotencyReference(key: string | null | undefined): string {
  if (!key || key.trim().length === 0) {
    return `payin:${randomUUID()}`;
  }
  const trimmed = key.trim();
  if (
    trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH ||
    /[\s\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    throw new AdminPayInError(
      400,
      "VALIDATION_ERROR",
      "Invalid Idempotency-Key header.",
      { idempotencyKey: "Use a key up to 200 characters without whitespace." },
    );
  }
  return `payin:${trimmed}`;
}

interface ActiveRuleRow {
  rule: typeof schema.splitRules.$inferSelect;
  destinationName: string;
}

async function loadActiveRuleRows(
  userId: string,
): Promise<ActiveRuleRow[]> {
  const db = getDb();
  const rules = await db
    .select()
    .from(schema.splitRules)
    .where(
      and(
        eq(schema.splitRules.userId, userId),
        eq(schema.splitRules.status, "active"),
        isNull(schema.splitRules.deletedAt),
      ),
    )
    .orderBy(schema.splitRules.priority, schema.splitRules.createdAt);

  if (rules.length === 0) return [];

  const walletIds = rules
    .filter((rule) => rule.destinationType === "wallet" && rule.walletId)
    .map((rule) => rule.walletId as string);
  const beneficiaryIds = rules
    .filter((rule) => rule.destinationType === "beneficiary" && rule.beneficiaryId)
    .map((rule) => rule.beneficiaryId as string);

  const [wallets, beneficiaries] = await Promise.all([
    walletIds.length > 0
      ? db
          .select()
          .from(schema.wallets)
          .where(
            and(
              eq(schema.wallets.userId, userId),
              inArray(schema.wallets.id, walletIds),
              isNull(schema.wallets.deletedAt),
            ),
          )
      : [],
    beneficiaryIds.length > 0
      ? db
          .select()
          .from(schema.beneficiaries)
          .where(
            and(
              eq(schema.beneficiaries.userId, userId),
              inArray(schema.beneficiaries.id, beneficiaryIds),
              isNull(schema.beneficiaries.deletedAt),
            ),
          )
      : [],
  ]);
  const walletById = new Map(wallets.map((wallet) => [wallet.id, wallet]));
  const beneficiaryById = new Map(
    beneficiaries.map((beneficiary) => [beneficiary.id, beneficiary]),
  );

  return rules
    .map((rule) => {
      const destinationName =
        rule.destinationType === "wallet"
          ? walletById.get(rule.walletId ?? "")?.name
          : beneficiaryById.get(rule.beneficiaryId ?? "")?.name;
      if (!destinationName) return null;
      return { rule, destinationName };
    })
    .filter((row): row is ActiveRuleRow => row !== null);
}

function toPlannerRules(rows: ActiveRuleRow[]): SplitPlannerRule[] {
  return rows.map(({ rule, destinationName }) => ({
    id: rule.id,
    name: rule.name,
    destinationType: rule.destinationType,
    destinationId:
      rule.destinationType === "wallet"
        ? (rule.walletId as string)
        : (rule.beneficiaryId as string),
    destinationName,
    method: rule.method,
    value: rule.value,
    priority: rule.priority,
    createdAt: rule.createdAt,
  }));
}

/**
 * Review step for FR-32: the selected user's eligibility, salary account and
 * active split rules. When an amount is supplied, the same split planner used
 * by execution previews the requested/allocated amounts.
 */
export async function getAdminPayInPreview(
  userId: string,
  amountMinor?: number | null,
): Promise<AdminPayInPreviewView | null> {
  const db = getDb();
  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!user) return null;

  const [[profile], [account], rules] = await Promise.all([
    db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, userId))
      .limit(1),
    db
      .select()
      .from(schema.salaryAccounts)
      .where(eq(schema.salaryAccounts.userId, userId))
      .limit(1),
    loadActiveRuleRows(userId),
  ]);

  const eligibility = derivePayInEligibility({
    kycStatus: profile?.kycStatus ?? "not_started",
    hasSalaryAccount: Boolean(account),
    salaryAccountStatus: account?.status ?? null,
    hasAccountNumber: Boolean(account?.accountNumber),
  });

  const hasAmount =
    typeof amountMinor === "number" &&
    Number.isSafeInteger(amountMinor) &&
    amountMinor > 0;

  let activeRules: AdminPayInRulePreview[];
  let totals: AdminPayInPreviewView["totals"] = null;

  if (hasAmount) {
    const plan = planSplit(amountMinor, amountMinor, toPlannerRules(rules));
    const allocationByRule = new Map(
      plan.allocations.map((allocation) => [allocation.ruleId, allocation]),
    );
    activeRules = rules.map(({ rule, destinationName }) => {
      const allocation = allocationByRule.get(rule.id);
      return {
        ruleId: rule.id,
        ruleName: rule.name,
        priority: rule.priority,
        method: rule.method,
        value: rule.value,
        destinationType: rule.destinationType,
        destinationName,
        requestedMinor: allocation?.requestedMinor ?? 0,
        allocatedMinor: allocation?.allocatedMinor ?? 0,
        status: allocation?.status ?? "planned",
        skipReason: allocation?.skipReason ?? null,
      };
    });
    totals = {
      requestedMinor: plan.totalRequestedMinor,
      allocatedMinor: plan.totalAllocatedMinor,
      skippedMinor: plan.skippedMinor,
      remainderMinor: plan.remainderMinor,
    };
  } else {
    activeRules = rules.map(({ rule, destinationName }) => ({
      ruleId: rule.id,
      ruleName: rule.name,
      priority: rule.priority,
      method: rule.method,
      value: rule.value,
      destinationType: rule.destinationType,
      destinationName,
      requestedMinor: null,
      allocatedMinor: null,
      status: null,
      skipReason: null,
    }));
  }

  return {
    user: { id: user.id, name: user.name, email: user.email },
    eligibility,
    salaryAccount: account
      ? {
          id: account.id,
          status: account.status,
          bankName: account.bankName,
          bankCode: account.bankCode,
          accountName: account.accountName,
          accountNumberMasked: account.accountNumber
            ? `••••••${account.accountNumber.slice(-4)}`
            : null,
          currency: account.currency,
          provisionedAt: account.provisionedAt?.toISOString() ?? null,
          createdAt: account.createdAt.toISOString(),
        }
      : null,
    activeRules,
    currency: account?.currency ?? "NGN",
    amountMinor: hasAmount ? amountMinor : null,
    totals,
    ready: eligibility.eligible && Boolean(account),
  };
}

function runStatusFor(
  paymentStatus: string,
  executionStatus: string | null,
): AdminRunSummaryView["status"] {
  if (paymentStatus !== "confirmed") return "failed";
  if (!executionStatus) return "completed";
  if (
    executionStatus === "successful" ||
    executionStatus === "partially_completed"
  ) {
    return "completed";
  }
  if (executionStatus === "failed") return "failed";
  return "split_pending";
}

/**
 * FR-32 admin salary pay-in. HePaid test mode has no sandbox endpoint that
 * credits a virtual account, so PaySplit records a clearly marked test salary
 * credit for the selected salary account and runs the exact same salary +
 * split pipeline (idempotent by run reference).
 */
export async function createAdminPayIn(
  input: CreateAdminPayInInput,
): Promise<CreateAdminPayInResult> {
  if (
    !Number.isSafeInteger(input.amountMinor) ||
    input.amountMinor <= 0
  ) {
    throw new AdminPayInError(
      400,
      "VALIDATION_ERROR",
      "Enter a salary amount greater than zero.",
      { amountMinor: "Enter a valid amount in kobo." },
    );
  }

  const db = getDb();
  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, input.userId))
    .limit(1);
  if (!user) {
    throw new AdminPayInError(404, "USER_NOT_FOUND", "User not found.");
  }

  const [[profile], [account]] = await Promise.all([
    db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, input.userId))
      .limit(1),
    db
      .select()
      .from(schema.salaryAccounts)
      .where(eq(schema.salaryAccounts.userId, input.userId))
      .limit(1),
  ]);

  const eligibility = derivePayInEligibility({
    kycStatus: profile?.kycStatus ?? "not_started",
    hasSalaryAccount: Boolean(account),
    salaryAccountStatus: account?.status ?? null,
    hasAccountNumber: Boolean(account?.accountNumber),
  });
  if (!eligibility.eligible || !account) {
    throw new AdminPayInError(
      409,
      "ADMIN_PAYIN_INELIGIBLE",
      eligibility.reason ?? "This user is not eligible for a salary pay-in.",
    );
  }

  const providerReference = normalizeIdempotencyReference(input.idempotencyKey);
  const runId = randomUUID();

  const [inserted] = await db
    .insert(schema.adminRuns)
    .values({
      id: runId,
      adminUserId: input.adminUserId,
      userId: input.userId,
      type: "salary_payin",
      amountMinor: input.amountMinor,
      currency: account.currency,
      providerReference,
      status: "pending",
      isTest: true,
    })
    .onConflictDoNothing({ target: schema.adminRuns.providerReference })
    .returning();

  if (!inserted) {
    const [existing] = await db
      .select()
      .from(schema.adminRuns)
      .where(eq(schema.adminRuns.providerReference, providerReference))
      .limit(1);
    if (!existing || existing.userId !== input.userId) {
      throw new AdminPayInError(
        409,
        "IDEMPOTENCY_CONFLICT",
        "This Idempotency-Key was already used for a different pay-in.",
      );
    }
    const detail = await getAdminRunDetail(existing.id);
    if (!detail) {
      throw new AdminPayInError(404, "RUN_NOT_FOUND", "Admin run not found.");
    }
    return { created: false, run: detail };
  }

  const now = new Date();
  const transaction: HePaidTransaction = {
    id: `admin-test-payin:${runId}`,
    reference: providerReference,
    mode: "Test",
    status: "Succeeded",
    amount: input.amountMinor,
    currency: account.currency,
    amountPaid: input.amountMinor,
    amountRefunded: 0,
    fee: 0,
    feeBearer: "Organization",
    amountDue: input.amountMinor,
    paidAt: now.toISOString(),
    failureReason: null,
    source: "VirtualAccount",
    virtualAccountId: account.providerAccountId,
    walletId: null,
    sender: {
      accountName: "PaySplit admin test pay-in",
      accountNumber: null,
      bankCode: null,
      sessionId: null,
    },
    createdAt: now.toISOString(),
  };

  try {
    const credit = await recordSalaryCredit({
      transaction,
      salaryAccount: account,
      source: "reconcile",
      adminRunId: runId,
      provider: input.provider,
    });

    const [payment] = credit.salaryPaymentId
      ? await db
          .select()
          .from(schema.salaryPayments)
          .where(eq(schema.salaryPayments.id, credit.salaryPaymentId))
          .limit(1)
      : [];
    const [execution] = await db
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.salaryPaymentId, credit.salaryPaymentId ?? ""))
      .limit(1);

    const status = runStatusFor(
      payment?.status ?? "failed",
      execution?.status ?? null,
    );

    await db
      .update(schema.adminRuns)
      .set({
        salaryPaymentId: payment?.id ?? null,
        providerTransactionId: transaction.id,
        submittedAmountMinor: input.amountMinor,
        confirmedAmountMinor:
          payment?.status === "confirmed" ? payment.amountMinor : null,
        splitExecutionId: execution?.id ?? null,
        status,
        result: {
          salaryPaymentStatus: payment?.status ?? null,
          executionStatus: execution?.status ?? null,
          sourceAmountMinor: payment?.amountMinor ?? input.amountMinor,
          allocatedMinor: execution
            ? execution.allocatedWalletMinor + execution.allocatedBeneficiaryMinor
            : 0,
          skippedMinor: execution?.skippedMinor ?? 0,
          remainderMinor: execution?.remainderMinor ?? input.amountMinor,
          allocationCount: execution ? undefined : 0,
        },
        updatedAt: new Date(),
      })
      .where(eq(schema.adminRuns.id, runId));

    await writeAuditLog(db, {
      actorType: "admin",
      actorId: input.adminUserId,
      action: "admin.payin_created",
      entityType: "admin_run",
      entityId: runId,
      metadata: {
        userId: input.userId,
        amountMinor: input.amountMinor,
        isTest: true,
        providerReference,
        status,
      },
    });

    const detail = await getAdminRunDetail(runId);
    if (!detail) {
      throw new AdminPayInError(404, "RUN_NOT_FOUND", "Admin run not found.");
    }
    return { created: true, run: detail };
  } catch (error) {
    if (error instanceof AdminPayInError) throw error;
    await db
      .update(schema.adminRuns)
      .set({
        status: "failed",
        result: {
          error:
            error instanceof Error
              ? error.message
              : "The test pay-in could not be recorded.",
        },
        updatedAt: new Date(),
      })
      .where(eq(schema.adminRuns.id, runId));

    await writeAuditLog(db, {
      actorType: "admin",
      actorId: input.adminUserId,
      action: "admin.payin_failed",
      entityType: "admin_run",
      entityId: runId,
      metadata: {
        userId: input.userId,
        amountMinor: input.amountMinor,
        isTest: true,
        providerReference,
      },
    });

    throw new AdminPayInError(
      502,
      "ADMIN_PAYIN_FAILED",
      "The test pay-in could not be recorded. No money moved.",
    );
  }
}

function toRunSummary(row: {
  run: typeof schema.adminRuns.$inferSelect;
  adminName: string;
  userName: string;
  userEmail: string;
}): AdminRunSummaryView {
  return {
    id: row.run.id,
    adminUserId: row.run.adminUserId,
    adminName: row.adminName,
    userId: row.run.userId,
    userName: row.userName,
    userEmail: row.userEmail,
    type: row.run.type,
    amountMinor: row.run.amountMinor,
    submittedAmountMinor: row.run.submittedAmountMinor,
    confirmedAmountMinor: row.run.confirmedAmountMinor,
    currency: row.run.currency,
    providerReference: row.run.providerReference,
    providerTransactionId: row.run.providerTransactionId,
    status: row.run.status,
    salaryPaymentId: row.run.salaryPaymentId,
    splitExecutionId: row.run.splitExecutionId,
    isTest: row.run.isTest,
    createdAt: row.run.createdAt.toISOString(),
    updatedAt: row.run.updatedAt.toISOString(),
  };
}

export async function listAdminRuns(
  query: ListAdminRunsQuery = {},
): Promise<AdminRunListView> {
  const db = getDb();
  const limit = normalizeLimit(query.limit);
  const offset = normalizeOffset(query.offset);
  const adminUser = alias(schema.users, "admin_user");
  const targetUser = alias(schema.users, "target_user");

  const filters: SQL[] = [];
  if (query.status && query.status !== "all") {
    filters.push(eq(schema.adminRuns.status, query.status));
  }
  const term = query.q?.trim();
  if (term) {
    const pattern = likePattern(term);
    const search = or(
      ilike(targetUser.name, pattern),
      ilike(targetUser.email, pattern),
      ilike(adminUser.name, pattern),
      ilike(schema.adminRuns.providerReference, pattern),
    );
    if (search) filters.push(search);
  }
  const where = filters.length > 0 ? and(...filters) : undefined;

  const [countRow] = await db
    .select({ total: sql<string>`count(*)::text` })
    .from(schema.adminRuns)
    .innerJoin(adminUser, eq(adminUser.id, schema.adminRuns.adminUserId))
    .innerJoin(targetUser, eq(targetUser.id, schema.adminRuns.userId))
    .where(where);
  const total = Number(countRow?.total ?? "0");

  const rows = await db
    .select({
      run: schema.adminRuns,
      adminName: adminUser.name,
      userName: targetUser.name,
      userEmail: targetUser.email,
    })
    .from(schema.adminRuns)
    .innerJoin(adminUser, eq(adminUser.id, schema.adminRuns.adminUserId))
    .innerJoin(targetUser, eq(targetUser.id, schema.adminRuns.userId))
    .where(where)
    .orderBy(desc(schema.adminRuns.createdAt), desc(schema.adminRuns.id))
    .limit(limit)
    .offset(offset);

  return {
    runs: rows.map(toRunSummary),
    pagination: {
      limit,
      offset,
      total,
      hasMore: offset + rows.length < total,
    },
  };
}

export async function getAdminRunDetail(
  runId: string,
): Promise<AdminRunDetailView | null> {
  const db = getDb();
  const adminUser = alias(schema.users, "admin_user");
  const targetUser = alias(schema.users, "target_user");
  const [row] = await db
    .select({
      run: schema.adminRuns,
      adminName: adminUser.name,
      userName: targetUser.name,
      userEmail: targetUser.email,
    })
    .from(schema.adminRuns)
    .innerJoin(adminUser, eq(adminUser.id, schema.adminRuns.adminUserId))
    .innerJoin(targetUser, eq(targetUser.id, schema.adminRuns.userId))
    .where(eq(schema.adminRuns.id, runId))
    .limit(1);
  if (!row) return null;

  const [salaryPayment, splitExecution] = await Promise.all([
    row.run.salaryPaymentId
      ? getAdminSalaryTransactionDetail(row.run.salaryPaymentId)
      : Promise.resolve(null),
    row.run.splitExecutionId
      ? getSplitExecutionDetail(row.run.userId, row.run.splitExecutionId)
      : Promise.resolve(null),
  ]);

  return {
    ...toRunSummary(row),
    result: row.run.result ?? null,
    salaryPayment,
    splitExecution,
  };
}
