import "server-only";
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {
  getFinancialEligibility,
  requireEligibleFinancialUser,
  type FinancialEligibility,
} from "@/lib/kyc/eligibility";
import { writeAuditLog } from "@/lib/security/audit";
import { SplitRuleError } from "./errors";
import {
  MAX_PERCENTAGE_BASIS_POINTS,
  type CreateSplitRuleInput,
  type RuleDestinationType,
  type RuleMethod,
  type RuleStatus,
  type UpdateSplitRuleInput,
} from "./validation";
import type {
  DeletedSplitRuleView,
  SplitRuleActivationBlocker,
  SplitRuleDestinationView,
  SplitRuleDetailView,
  SplitRuleExecutionHistoryView,
  SplitRulePreviewView,
  SplitRuleReadinessBlocker,
  SplitRuleReadinessView,
  SplitRuleView,
} from "./view-types";

export type {
  DeletedSplitRuleView,
  SplitRuleActivationBlocker,
  SplitRuleActivationPreviewView,
  SplitRuleDestinationView,
  SplitRuleDetailView,
  SplitRuleExecutionHistoryView,
  SplitRulePreviewView,
  SplitRuleReadinessBlocker,
  SplitRuleReadinessView,
  SplitRuleReviewView,
  SplitRuleView,
} from "./view-types";

type SplitRuleRow = typeof schema.splitRules.$inferSelect;
type WalletRow = typeof schema.wallets.$inferSelect;
type BeneficiaryRow = typeof schema.beneficiaries.$inferSelect;
type SplitAllocationRow = typeof schema.splitAllocations.$inferSelect;
type SplitExecutionRow = typeof schema.splitExecutions.$inferSelect;
type SplitRuleTx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type SplitRuleExecutor = Pick<Database, "select" | "insert" | "update">;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_HISTORY_LIMIT = 20;
const MAX_HISTORY_LIMIT = 100;

export interface SplitRuleServiceOptions {
  historyLimit?: number;
}

export interface CreateSplitRuleServiceInput extends CreateSplitRuleInput {
  userId: string;
}

export interface UpdateSplitRuleServiceInput extends UpdateSplitRuleInput {
  userId: string;
  ruleId: string;
}

function executor(tx?: SplitRuleTx): SplitRuleExecutor {
  return (tx ?? getDb()) as unknown as SplitRuleExecutor;
}

function assertUserId(userId: string): void {
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new SplitRuleError(400, "VALIDATION_ERROR", "A user id is required.");
  }
}

function assertRuleId(ruleId: string): void {
  if (typeof ruleId !== "string" || !UUID_RE.test(ruleId)) {
    throw new SplitRuleError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { ruleId: "Enter a valid split rule id." },
    );
  }
}

function validationError(fields: Record<string, string>): SplitRuleError {
  return new SplitRuleError(
    400,
    "VALIDATION_ERROR",
    "Please check the highlighted fields.",
    fields,
  );
}

function destinationNotFound(destinationType: RuleDestinationType): SplitRuleError {
  return new SplitRuleError(
    404,
    "DESTINATION_NOT_FOUND",
    destinationType === "wallet" ? "Wallet not found." : "Beneficiary not found.",
    { destinationId: "Choose one of your saved destinations." },
  );
}

function duplicateDestinationError(): SplitRuleError {
  return new SplitRuleError(
    409,
    "RULE_ALREADY_EXISTS_FOR_DESTINATION",
    "A split rule already exists for this destination. Edit the existing rule instead.",
    { destinationId: "This destination already has a split rule." },
  );
}

function invalidRuleStatus(message: string): SplitRuleError {
  return new SplitRuleError(409, "INVALID_RULE_STATUS", message);
}

function pgErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const direct = error as { code?: unknown; cause?: unknown };
  if (typeof direct.code === "string") return direct.code;
  if (direct.cause && typeof direct.cause === "object") {
    const cause = direct.cause as { code?: unknown };
    if (typeof cause.code === "string") return cause.code;
  }
  return undefined;
}

function isUniqueViolation(error: unknown): boolean {
  return pgErrorCode(error) === "23505";
}

function assertAllocationValue(method: RuleMethod, value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw validationError({
      value:
        method === "fixed"
          ? "Enter a fixed amount of at least 1 kobo."
          : "Percentage must be between 0.01% and 100% (1-10000 basis points).",
    });
  }
  if (method === "percentage" && value > MAX_PERCENTAGE_BASIS_POINTS) {
    throw validationError({
      value: "Percentage must be between 0.01% and 100% (1-10000 basis points).",
    });
  }
}

function normalizeHistoryLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_HISTORY_LIMIT;
  }
  const floored = Math.floor(limit);
  if (floored < 1) return 1;
  if (floored > MAX_HISTORY_LIMIT) return MAX_HISTORY_LIMIT;
  return floored;
}

function walletDestination(wallet: WalletRow): SplitRuleDestinationView {
  return {
    type: "wallet",
    id: wallet.id,
    name: wallet.name,
    category: wallet.category,
    currency: wallet.currency,
    bankCode: null,
    bankName: null,
    accountNumberMasked: null,
    accountName: null,
  };
}

function beneficiaryDestination(
  beneficiary: BeneficiaryRow,
): SplitRuleDestinationView {
  return {
    type: "beneficiary",
    id: beneficiary.id,
    name: beneficiary.name,
    category: beneficiary.category,
    currency: "NGN",
    bankCode: beneficiary.bankCode,
    bankName: beneficiary.bankName,
    accountNumberMasked: beneficiary.accountNumberMasked,
    accountName: beneficiary.accountName,
  };
}

async function loadDestinationOptional(
  db: SplitRuleExecutor,
  userId: string,
  destinationType: RuleDestinationType,
  destinationId: string,
): Promise<SplitRuleDestinationView | null> {
  if (destinationType === "wallet") {
    const [wallet] = await db
      .select()
      .from(schema.wallets)
      .where(
        and(
          eq(schema.wallets.id, destinationId),
          eq(schema.wallets.userId, userId),
          isNull(schema.wallets.deletedAt),
        ),
      )
      .limit(1);
    return wallet ? walletDestination(wallet) : null;
  }
  const [beneficiary] = await db
    .select()
    .from(schema.beneficiaries)
    .where(
      and(
        eq(schema.beneficiaries.id, destinationId),
        eq(schema.beneficiaries.userId, userId),
        isNull(schema.beneficiaries.deletedAt),
      ),
    )
    .limit(1);
  return beneficiary ? beneficiaryDestination(beneficiary) : null;
}

async function loadDestinationStrict(
  db: SplitRuleExecutor,
  userId: string,
  destinationType: RuleDestinationType,
  destinationId: string,
): Promise<SplitRuleDestinationView> {
  const destination = await loadDestinationOptional(
    db,
    userId,
    destinationType,
    destinationId,
  );
  if (!destination) throw destinationNotFound(destinationType);
  return destination;
}

async function assertDestinationHasNoLiveRule(
  db: SplitRuleExecutor,
  userId: string,
  destinationType: RuleDestinationType,
  destinationId: string,
  excludeRuleId?: string,
): Promise<void> {
  const destinationFilter =
    destinationType === "wallet"
      ? eq(schema.splitRules.walletId, destinationId)
      : eq(schema.splitRules.beneficiaryId, destinationId);
  const filters = [
    eq(schema.splitRules.userId, userId),
    destinationFilter,
    isNull(schema.splitRules.deletedAt),
  ];
  if (excludeRuleId) {
    filters.push(ne(schema.splitRules.id, excludeRuleId));
  }
  const [existing] = await db
    .select({ id: schema.splitRules.id })
    .from(schema.splitRules)
    .where(and(...filters))
    .limit(1);
  if (existing) throw duplicateDestinationError();
}

function destinationIdOf(rule: SplitRuleRow): string {
  return rule.destinationType === "wallet"
    ? (rule.walletId ?? "")
    : (rule.beneficiaryId ?? "");
}

function valueUnitOf(method: RuleMethod): "minor" | "basis_points" {
  return method === "fixed" ? "minor" : "basis_points";
}

function buildReadiness(
  status: RuleStatus,
  eligibility: FinancialEligibility,
  destination: SplitRuleDestinationView | null,
): SplitRuleReadinessView {
  const blockers: SplitRuleReadinessBlocker[] = [];
  if (status !== "active") blockers.push("RULE_NOT_ACTIVE");
  if (!eligibility.eligible) blockers.push("KYC_NOT_APPROVED");
  if (!destination) blockers.push("DESTINATION_UNAVAILABLE");
  return { ready: blockers.length === 0, blockers };
}

function toRuleView(
  rule: SplitRuleRow,
  destination: SplitRuleDestinationView | null,
  eligibility: FinancialEligibility,
): SplitRuleView {
  return {
    id: rule.id,
    name: rule.name,
    destinationType: rule.destinationType,
    destinationId: destinationIdOf(rule),
    destination,
    method: rule.method,
    value: rule.value,
    valueUnit: valueUnitOf(rule.method),
    priority: rule.priority,
    status: rule.status,
    activatedAt: rule.activatedAt?.toISOString() ?? null,
    deletedAt: rule.deletedAt?.toISOString() ?? null,
    readiness: buildReadiness(rule.status, eligibility, destination),
    createdAt: rule.createdAt.toISOString(),
    updatedAt: rule.updatedAt.toISOString(),
  };
}

function toExecutionHistoryView(
  allocation: SplitAllocationRow,
  execution: SplitExecutionRow,
): SplitRuleExecutionHistoryView {
  return {
    id: allocation.id,
    executionId: execution.id,
    executionReference: execution.reference,
    trigger: execution.trigger,
    executionStatus: execution.status,
    executionCreatedAt: execution.createdAt.toISOString(),
    executionCompletedAt: execution.completedAt?.toISOString() ?? null,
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
    reason: allocation.reason,
    ledgerTransactionId: allocation.ledgerTransactionId,
    transferId: allocation.transferId,
    createdAt: allocation.createdAt.toISOString(),
    updatedAt: allocation.updatedAt.toISOString(),
  };
}

async function readExecutionHistory(
  userId: string,
  ruleId: string,
  limit: number,
): Promise<SplitRuleExecutionHistoryView[]> {
  const rows = await getDb()
    .select({
      allocation: schema.splitAllocations,
      execution: schema.splitExecutions,
    })
    .from(schema.splitAllocations)
    .innerJoin(
      schema.splitExecutions,
      eq(schema.splitAllocations.executionId, schema.splitExecutions.id),
    )
    .where(
      and(
        eq(schema.splitAllocations.ruleId, ruleId),
        eq(schema.splitExecutions.userId, userId),
      ),
    )
    .orderBy(
      desc(schema.splitExecutions.createdAt),
      desc(schema.splitAllocations.createdAt),
      desc(schema.splitAllocations.id),
    )
    .limit(limit);
  return rows.map((row) => toExecutionHistoryView(row.allocation, row.execution));
}

/**
 * Create a draft Split Rule for one of the user's saved Wallets or
 * Beneficiaries. Draft CRUD is allowed before KYC approval; activation is a
 * separate explicitly confirmed, KYC-gated action.
 */
export async function createSplitRule(
  input: CreateSplitRuleServiceInput,
): Promise<SplitRuleDetailView> {
  assertUserId(input.userId);
  assertAllocationValue(input.method, input.value);
  const db = getDb();
  let createdRuleId: string | null = null;

  try {
    await db.transaction(async (tx) => {
      await loadDestinationStrict(
        executor(tx),
        input.userId,
        input.destinationType,
        input.destinationId,
      );
      await assertDestinationHasNoLiveRule(
        executor(tx),
        input.userId,
        input.destinationType,
        input.destinationId,
      );

      const now = new Date();
      const [rule] = await tx
        .insert(schema.splitRules)
        .values({
          userId: input.userId,
          name: input.name.trim(),
          destinationType: input.destinationType,
          walletId:
            input.destinationType === "wallet" ? input.destinationId : null,
          beneficiaryId:
            input.destinationType === "beneficiary"
              ? input.destinationId
              : null,
          method: input.method,
          value: input.value,
          priority: input.priority,
          status: "draft",
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await writeAuditLog(tx, {
        actorType: "user",
        actorId: input.userId,
        action: "split_rule.created",
        entityType: "split_rule",
        entityId: rule.id,
        metadata: {
          destinationType: rule.destinationType,
          destinationId: input.destinationId,
          method: rule.method,
          value: rule.value,
          priority: rule.priority,
          status: rule.status,
        },
      });
      createdRuleId = rule.id;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicateDestinationError();
    throw error;
  }

  if (!createdRuleId) {
    throw new SplitRuleError(
      500,
      "RULE_CREATE_FAILED",
      "The split rule could not be loaded after creation.",
    );
  }
  return getSplitRuleDetail(input.userId, createdRuleId);
}

/**
 * List the user's live Split Rules in execution order (priority ascending,
 * then earlier-created first). Supports All / Draft / Active / Paused filters.
 */
export async function listSplitRules(
  userId: string,
  options: { status?: "all" | RuleStatus } = {},
): Promise<SplitRuleView[]> {
  assertUserId(userId);
  const status = options.status ?? "all";
  const db = getDb();
  const filters = [
    eq(schema.splitRules.userId, userId),
    isNull(schema.splitRules.deletedAt),
  ];
  if (status !== "all") {
    filters.push(eq(schema.splitRules.status, status));
  }

  const rows = await db
    .select()
    .from(schema.splitRules)
    .where(and(...filters))
    .orderBy(
      asc(schema.splitRules.priority),
      asc(schema.splitRules.createdAt),
      asc(schema.splitRules.id),
    );
  if (rows.length === 0) return [];

  const walletIds = rows
    .filter((rule) => rule.destinationType === "wallet" && rule.walletId)
    .map((rule) => rule.walletId as string);
  const beneficiaryIds = rows
    .filter(
      (rule) => rule.destinationType === "beneficiary" && rule.beneficiaryId,
    )
    .map((rule) => rule.beneficiaryId as string);

  const [wallets, beneficiaries, eligibility] = await Promise.all([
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
      : Promise.resolve([] as WalletRow[]),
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
      : Promise.resolve([] as BeneficiaryRow[]),
    getFinancialEligibility(userId),
  ]);

  const destinationByKey = new Map<string, SplitRuleDestinationView>();
  for (const wallet of wallets) {
    destinationByKey.set(`wallet:${wallet.id}`, walletDestination(wallet));
  }
  for (const beneficiary of beneficiaries) {
    destinationByKey.set(
      `beneficiary:${beneficiary.id}`,
      beneficiaryDestination(beneficiary),
    );
  }

  return rows.map((rule) =>
    toRuleView(
      rule,
      destinationByKey.get(
        `${rule.destinationType}:${destinationIdOf(rule)}`,
      ) ?? null,
      eligibility,
    ),
  );
}

/**
 * Complete Split Rule detail: configuration, destination summary, readiness
 * and immutable allocation/execution history snapshots.
 */
export async function getSplitRuleDetail(
  userId: string,
  ruleId: string,
  options: SplitRuleServiceOptions = {},
): Promise<SplitRuleDetailView> {
  assertUserId(userId);
  assertRuleId(ruleId);
  const db = getDb();

  const [rule] = await db
    .select()
    .from(schema.splitRules)
    .where(
      and(
        eq(schema.splitRules.id, ruleId),
        eq(schema.splitRules.userId, userId),
        isNull(schema.splitRules.deletedAt),
      ),
    )
    .limit(1);
  if (!rule) {
    throw new SplitRuleError(
      404,
      "RULE_NOT_FOUND",
      "Split rule not found.",
    );
  }

  const [destination, eligibility, executionHistory] = await Promise.all([
    loadDestinationOptional(
      db,
      userId,
      rule.destinationType,
      destinationIdOf(rule),
    ),
    getFinancialEligibility(userId),
    readExecutionHistory(
      userId,
      ruleId,
      normalizeHistoryLimit(options.historyLimit),
    ),
  ]);

  return {
    ...toRuleView(rule, destination, eligibility),
    executionHistory,
  };
}

/**
 * Edit rule configuration and/or priority. Any destination change validates
 * ownership and the one-live-rule-per-destination rule. Effective method/value
 * combinations are validated after applying partial edits.
 */
export async function updateSplitRule(
  input: UpdateSplitRuleServiceInput,
): Promise<SplitRuleDetailView> {
  assertUserId(input.userId);
  assertRuleId(input.ruleId);
  const hasDestinationType = input.destinationType !== undefined;
  const hasDestinationId = input.destinationId !== undefined;
  if (hasDestinationType !== hasDestinationId) {
    throw validationError({
      [hasDestinationType ? "destinationId" : "destinationType"]:
        "Provide both destinationType and destinationId to change the destination.",
    });
  }

  const db = getDb();
  try {
    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(schema.splitRules)
        .where(
          and(
            eq(schema.splitRules.id, input.ruleId),
            eq(schema.splitRules.userId, input.userId),
            isNull(schema.splitRules.deletedAt),
          ),
        )
        .limit(1)
        .for("update");
      if (!existing) {
        throw new SplitRuleError(
          404,
          "RULE_NOT_FOUND",
          "Split rule not found.",
        );
      }

      const updates: Partial<typeof schema.splitRules.$inferInsert> = {};
      if (input.name !== undefined) updates.name = input.name.trim();
      if (input.priority !== undefined) updates.priority = input.priority;

      if (input.method !== undefined || input.value !== undefined) {
        const effectiveMethod = input.method ?? existing.method;
        const effectiveValue = input.value ?? existing.value;
        assertAllocationValue(effectiveMethod, effectiveValue);
        if (input.method !== undefined) updates.method = input.method;
        if (input.value !== undefined) updates.value = input.value;
      }

      if (hasDestinationType && hasDestinationId) {
        const nextType = input.destinationType as RuleDestinationType;
        const nextId = input.destinationId as string;
        const currentId = destinationIdOf(existing);
        const destinationChanged =
          nextType !== existing.destinationType || nextId !== currentId;
        if (destinationChanged) {
          await loadDestinationStrict(
            executor(tx),
            input.userId,
            nextType,
            nextId,
          );
          await assertDestinationHasNoLiveRule(
            executor(tx),
            input.userId,
            nextType,
            nextId,
            existing.id,
          );
          updates.destinationType = nextType;
          updates.walletId = nextType === "wallet" ? nextId : null;
          updates.beneficiaryId = nextType === "beneficiary" ? nextId : null;
        }
      }

      if (Object.keys(updates).length === 0) {
        throw validationError({
          form: "Provide at least one field to update.",
        });
      }

      const now = new Date();
      await tx
        .update(schema.splitRules)
        .set({ ...updates, updatedAt: now })
        .where(eq(schema.splitRules.id, existing.id));
      await writeAuditLog(tx, {
        actorType: "user",
        actorId: input.userId,
        action: "split_rule.updated",
        entityType: "split_rule",
        entityId: existing.id,
        metadata: {
          changedFields: Object.keys(updates),
          status: existing.status,
        },
      });
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicateDestinationError();
    throw error;
  }

  return getSplitRuleDetail(input.userId, input.ruleId);
}

/**
 * Review a rule before activation. Always returns a preview; activation
 * readiness reports KYC and status blockers without leaking restricted data.
 */
export async function previewSplitRule(
  userId: string,
  ruleId: string,
): Promise<SplitRulePreviewView> {
  assertUserId(userId);
  assertRuleId(ruleId);
  const db = getDb();

  const [rule] = await db
    .select()
    .from(schema.splitRules)
    .where(
      and(
        eq(schema.splitRules.id, ruleId),
        eq(schema.splitRules.userId, userId),
        isNull(schema.splitRules.deletedAt),
      ),
    )
    .limit(1);
  if (!rule) {
    throw new SplitRuleError(404, "RULE_NOT_FOUND", "Split rule not found.");
  }

  const [destination, eligibility] = await Promise.all([
    loadDestinationOptional(
      db,
      userId,
      rule.destinationType,
      destinationIdOf(rule),
    ),
    getFinancialEligibility(userId),
  ]);

  const blockers: SplitRuleActivationBlocker[] = [];
  if (rule.status !== "draft") blockers.push("RULE_NOT_DRAFT");
  if (!eligibility.eligible) blockers.push("KYC_NOT_APPROVED");
  if (!destination) blockers.push("DESTINATION_UNAVAILABLE");

  let message: string | null = null;
  if (!eligibility.eligible) {
    message = eligibility.message;
  } else if (rule.status === "active") {
    message = "This rule is already active.";
  } else if (rule.status === "paused") {
    message = "This rule is paused. Resume it to make it active again.";
  }

  return {
    rule: toRuleView(rule, destination, eligibility),
    review: {
      ruleName: rule.name,
      destination,
      category: destination?.category ?? null,
      allocationMethod: rule.method,
      allocationValue: rule.value,
      valueUnit: valueUnitOf(rule.method),
      priority: rule.priority,
    },
    activation: {
      canActivate: blockers.length === 0,
      requiresConfirmation: true,
      status: rule.status,
      blockers,
      kycStatus: eligibility.kycStatus,
      message,
      nextStep: eligibility.nextStep,
    },
  };
}

/**
 * Explicitly activate a draft rule. Requires approved KYC and a live
 * destination; sets activatedAt so future automatic/manual runs can use it.
 */
export async function activateSplitRule(
  userId: string,
  ruleId: string,
): Promise<SplitRuleDetailView> {
  assertUserId(userId);
  assertRuleId(ruleId);
  const db = getDb();

  await db.transaction(async (tx) => {
    const [rule] = await tx
      .select()
      .from(schema.splitRules)
      .where(
        and(
          eq(schema.splitRules.id, ruleId),
          eq(schema.splitRules.userId, userId),
          isNull(schema.splitRules.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!rule) {
      throw new SplitRuleError(404, "RULE_NOT_FOUND", "Split rule not found.");
    }
    await requireEligibleFinancialUser(userId);
    if (rule.status !== "draft") {
      throw invalidRuleStatus(
        rule.status === "active"
          ? "This split rule is already active."
          : "Paused rules must be resumed instead of activated.",
      );
    }
    await loadDestinationStrict(
      executor(tx),
      userId,
      rule.destinationType,
      destinationIdOf(rule),
    );

    const now = new Date();
    await tx
      .update(schema.splitRules)
      .set({
        status: "active",
        activatedAt: rule.activatedAt ?? now,
        updatedAt: now,
      })
      .where(eq(schema.splitRules.id, rule.id));
    await writeAuditLog(tx, {
      actorType: "user",
      actorId: userId,
      action: "split_rule.activated",
      entityType: "split_rule",
      entityId: rule.id,
      metadata: {
        destinationType: rule.destinationType,
        destinationId: destinationIdOf(rule),
        method: rule.method,
        value: rule.value,
        priority: rule.priority,
      },
    });
  });

  return getSplitRuleDetail(userId, ruleId);
}

/** Pause an active rule. Future executions skip it; history is untouched. */
export async function pauseSplitRule(
  userId: string,
  ruleId: string,
): Promise<SplitRuleDetailView> {
  assertUserId(userId);
  assertRuleId(ruleId);
  const db = getDb();

  await db.transaction(async (tx) => {
    const [rule] = await tx
      .select()
      .from(schema.splitRules)
      .where(
        and(
          eq(schema.splitRules.id, ruleId),
          eq(schema.splitRules.userId, userId),
          isNull(schema.splitRules.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!rule) {
      throw new SplitRuleError(404, "RULE_NOT_FOUND", "Split rule not found.");
    }
    if (rule.status !== "active") {
      throw invalidRuleStatus("Only active split rules can be paused.");
    }

    const now = new Date();
    await tx
      .update(schema.splitRules)
      .set({ status: "paused", updatedAt: now })
      .where(eq(schema.splitRules.id, rule.id));
    await writeAuditLog(tx, {
      actorType: "user",
      actorId: userId,
      action: "split_rule.paused",
      entityType: "split_rule",
      entityId: rule.id,
      metadata: {
        destinationType: rule.destinationType,
        destinationId: destinationIdOf(rule),
      },
    });
  });

  return getSplitRuleDetail(userId, ruleId);
}

/**
 * Resume a paused rule. Resuming makes it eligible for future executions, so
 * approved KYC is required again.
 */
export async function resumeSplitRule(
  userId: string,
  ruleId: string,
): Promise<SplitRuleDetailView> {
  assertUserId(userId);
  assertRuleId(ruleId);
  const db = getDb();

  await db.transaction(async (tx) => {
    const [rule] = await tx
      .select()
      .from(schema.splitRules)
      .where(
        and(
          eq(schema.splitRules.id, ruleId),
          eq(schema.splitRules.userId, userId),
          isNull(schema.splitRules.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!rule) {
      throw new SplitRuleError(404, "RULE_NOT_FOUND", "Split rule not found.");
    }
    await requireEligibleFinancialUser(userId);
    if (rule.status !== "paused") {
      throw invalidRuleStatus("Only paused split rules can be resumed.");
    }
    await loadDestinationStrict(
      executor(tx),
      userId,
      rule.destinationType,
      destinationIdOf(rule),
    );

    const now = new Date();
    await tx
      .update(schema.splitRules)
      .set({
        status: "active",
        activatedAt: rule.activatedAt ?? now,
        updatedAt: now,
      })
      .where(eq(schema.splitRules.id, rule.id));
    await writeAuditLog(tx, {
      actorType: "user",
      actorId: userId,
      action: "split_rule.resumed",
      entityType: "split_rule",
      entityId: rule.id,
      metadata: {
        destinationType: rule.destinationType,
        destinationId: destinationIdOf(rule),
      },
    });
  });

  return getSplitRuleDetail(userId, ruleId);
}

/**
 * Soft-delete a Split Rule. Allocation snapshots and execution history remain
 * intact, and the destination becomes available for a new rule.
 */
export async function deleteSplitRule(
  userId: string,
  ruleId: string,
): Promise<DeletedSplitRuleView> {
  assertUserId(userId);
  assertRuleId(ruleId);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [rule] = await tx
      .select()
      .from(schema.splitRules)
      .where(
        and(
          eq(schema.splitRules.id, ruleId),
          eq(schema.splitRules.userId, userId),
          isNull(schema.splitRules.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!rule) {
      throw new SplitRuleError(404, "RULE_NOT_FOUND", "Split rule not found.");
    }

    const now = new Date();
    const [deleted] = await tx
      .update(schema.splitRules)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(schema.splitRules.id, rule.id))
      .returning();
    await writeAuditLog(tx, {
      actorType: "user",
      actorId: userId,
      action: "split_rule.deleted",
      entityType: "split_rule",
      entityId: rule.id,
      metadata: {
        destinationType: rule.destinationType,
        destinationId: destinationIdOf(rule),
        previousStatus: rule.status,
      },
    });

    return {
      id: deleted.id,
      deletedAt: (deleted.deletedAt ?? now).toISOString(),
    };
  });
}
