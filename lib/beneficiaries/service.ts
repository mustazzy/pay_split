import "server-only";
import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { getHePaidProvider, type HePaidProvider } from "@/lib/hepaid/provider";
import { writeAuditLog } from "@/lib/security/audit";
import { TransferError } from "@/lib/transfers/errors";
import { listBanks, resolveBankAccount } from "@/lib/transfers/service";
import { BeneficiaryError } from "./errors";
import {
  BeneficiaryProtectionError,
  normalizeAccountNumber,
  protectBeneficiaryAccountNumber,
  revealBeneficiaryAccountNumber,
  toBeneficiaryView,
} from "./protection";
import type {
  BeneficiaryDetailView,
  BeneficiaryLinkedRuleView,
  BeneficiaryTransferSummaryView,
  BeneficiaryView,
} from "./view-types";
import type {
  CreateBeneficiaryInput,
  UpdateBeneficiaryInput,
} from "./validation";

export type {
  BeneficiaryDetailView,
  BeneficiaryLinkedRuleView,
  BeneficiaryTransferSummaryView,
  BeneficiaryView,
} from "./view-types";

type SplitRuleRow = typeof schema.splitRules.$inferSelect;
type TransferRow = typeof schema.transfers.$inferSelect;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_RECENT_TRANSFER_LIMIT = 20;
const MAX_RECENT_TRANSFER_LIMIT = 100;

export interface BeneficiaryServiceOptions {
  provider?: HePaidProvider;
}

export interface CreateBeneficiaryServiceInput extends CreateBeneficiaryInput {
  userId: string;
}

export interface UpdateBeneficiaryServiceInput extends UpdateBeneficiaryInput {
  userId: string;
  beneficiaryId: string;
}

export interface DeletedBeneficiaryView {
  id: string;
  deletedAt: string;
}

function assertUserId(userId: string): void {
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new BeneficiaryError(400, "VALIDATION_ERROR", "A user id is required.");
  }
}

function assertBeneficiaryId(beneficiaryId: string): void {
  if (typeof beneficiaryId !== "string" || !UUID_RE.test(beneficiaryId)) {
    throw new BeneficiaryError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { beneficiaryId: "Enter a valid beneficiary id." },
    );
  }
}

function normalizeNarration(
  value: string | null | undefined,
): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function mapTransferError(error: TransferError): BeneficiaryError {
  return new BeneficiaryError(
    error.status,
    error.code,
    error.message,
    error.fields,
  );
}

function normalizeRecentTransferLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_RECENT_TRANSFER_LIMIT;
  }
  const floored = Math.floor(limit);
  if (floored < 1) return 1;
  if (floored > MAX_RECENT_TRANSFER_LIMIT) {
    return MAX_RECENT_TRANSFER_LIMIT;
  }
  return floored;
}

function toLinkedRuleView(rule: SplitRuleRow): BeneficiaryLinkedRuleView {
  return {
    id: rule.id,
    name: rule.name,
    method: rule.method,
    value: rule.value,
    priority: rule.priority,
    status: rule.status,
    activatedAt: rule.activatedAt?.toISOString() ?? null,
    createdAt: rule.createdAt.toISOString(),
    updatedAt: rule.updatedAt.toISOString(),
  };
}

function toTransferSummaryView(
  row: TransferRow,
): BeneficiaryTransferSummaryView {
  return {
    id: row.id,
    providerReference: row.providerReference,
    status: row.status,
    amountMinor: row.amountMinor,
    feeMinor: row.feeMinor,
    currency: row.currency,
    failureReason: row.failureReason,
    bankCode: row.bankCode,
    accountNumberMasked: row.accountNumberMasked,
    accountName: row.accountName,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

interface ResolvedBeneficiaryAccount {
  bankCode: string;
  bankName: string;
  accountNumberMasked: string;
  accountNumberEncrypted: string;
  accountName: string;
  resolvedAt: Date;
}

/**
 * Resolve and protect a beneficiary account. Account lookup is performed
 * through the HePaid provider; when the provider omits the bank name we fall
 * back to the provider bank list (then any client-supplied bank name).
 */
async function resolveAndProtectBeneficiaryAccount(input: {
  bankCode: string;
  accountNumber: string;
  bankName?: string;
  provider?: HePaidProvider;
}): Promise<ResolvedBeneficiaryAccount> {
  const provider = input.provider ?? getHePaidProvider();

  let resolved;
  try {
    resolved = await resolveBankAccount({
      bankCode: input.bankCode,
      accountNumber: input.accountNumber,
      provider,
    });
  } catch (error) {
    if (error instanceof TransferError) throw mapTransferError(error);
    throw error;
  }

  let bankName =
    resolved.bankName?.trim() || input.bankName?.trim() || null;
  if (!bankName) {
    try {
      const banks = await listBanks({ provider });
      bankName =
        banks.find((bank) => bank.code === resolved.bankCode)?.name.trim() ??
        null;
    } catch (error) {
      if (error instanceof TransferError) throw mapTransferError(error);
      throw error;
    }
  }
  if (!bankName) {
    throw new BeneficiaryError(
      422,
      "BANK_NAME_UNAVAILABLE",
      "We couldn't confirm the bank for this account. Choose a supported bank and try again.",
      { bankCode: "Choose a supported bank." },
    );
  }

  let normalized: string;
  try {
    normalized = normalizeAccountNumber(input.accountNumber);
  } catch (error) {
    if (error instanceof BeneficiaryProtectionError) {
      throw new BeneficiaryError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        { accountNumber: error.message },
      );
    }
    throw error;
  }
  const protectedAccount = protectBeneficiaryAccountNumber(normalized);

  return {
    bankCode: resolved.bankCode,
    bankName,
    accountNumberMasked: protectedAccount.accountNumberMasked,
    accountNumberEncrypted: protectedAccount.accountNumberEncrypted,
    accountName: resolved.accountName,
    resolvedAt: new Date(),
  };
}

async function readLinkedRule(
  userId: string,
  beneficiaryId: string,
): Promise<SplitRuleRow | null> {
  const [rule] = await getDb()
    .select()
    .from(schema.splitRules)
    .where(
      and(
        eq(schema.splitRules.userId, userId),
        eq(schema.splitRules.beneficiaryId, beneficiaryId),
        isNull(schema.splitRules.deletedAt),
      ),
    )
    .limit(1);
  return rule ?? null;
}

/**
 * Create a Beneficiary after validating the bank/account through HePaid.
 * The full account number is only stored encrypted and masked on responses.
 */
export async function createBeneficiary(
  input: CreateBeneficiaryServiceInput,
  options: BeneficiaryServiceOptions = {},
): Promise<BeneficiaryDetailView> {
  assertUserId(input.userId);
  const resolved = await resolveAndProtectBeneficiaryAccount({
    bankCode: input.bankCode,
    accountNumber: input.accountNumber,
    bankName: input.bankName,
    provider: options.provider,
  });

  const db = getDb();
  const created = await db.transaction(async (tx) => {
    const now = new Date();
    const [row] = await tx
      .insert(schema.beneficiaries)
      .values({
        userId: input.userId,
        name: input.name.trim(),
        category: input.category,
        bankCode: resolved.bankCode,
        bankName: resolved.bankName,
        accountNumberMasked: resolved.accountNumberMasked,
        accountNumberEncrypted: resolved.accountNumberEncrypted,
        accountName: resolved.accountName,
        narration: normalizeNarration(input.narration),
        resolvedAt: resolved.resolvedAt,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await writeAuditLog(tx, {
      actorType: "user",
      actorId: input.userId,
      action: "beneficiary.created",
      entityType: "beneficiary",
      entityId: row.id,
      metadata: {
        category: row.category,
        bankCode: row.bankCode,
      },
    });
    return row;
  });

  return getBeneficiaryDetail(input.userId, created.id);
}

/** List the user's active Beneficiaries, newest first. */
export async function listBeneficiaries(
  userId: string,
): Promise<BeneficiaryView[]> {
  assertUserId(userId);
  const rows = await getDb()
    .select()
    .from(schema.beneficiaries)
    .where(
      and(
        eq(schema.beneficiaries.userId, userId),
        isNull(schema.beneficiaries.deletedAt),
      ),
    )
    .orderBy(
      desc(schema.beneficiaries.createdAt),
      desc(schema.beneficiaries.id),
    );
  return rows.map(toBeneficiaryView);
}

/**
 * Beneficiary detail: masked account fields, linked split rule and recent
 * transfer history.
 */
export async function getBeneficiaryDetail(
  userId: string,
  beneficiaryId: string,
  options: { recentTransferLimit?: number } = {},
): Promise<BeneficiaryDetailView> {
  assertUserId(userId);
  assertBeneficiaryId(beneficiaryId);
  const db = getDb();

  const [row] = await db
    .select()
    .from(schema.beneficiaries)
    .where(
      and(
        eq(schema.beneficiaries.id, beneficiaryId),
        eq(schema.beneficiaries.userId, userId),
        isNull(schema.beneficiaries.deletedAt),
      ),
    )
    .limit(1);
  if (!row) {
    throw new BeneficiaryError(
      404,
      "BENEFICIARY_NOT_FOUND",
      "Beneficiary not found.",
    );
  }

  const [linkedRule, transfers] = await Promise.all([
    readLinkedRule(userId, beneficiaryId),
    db
      .select()
      .from(schema.transfers)
      .where(
        and(
          eq(schema.transfers.userId, userId),
          eq(schema.transfers.beneficiaryId, beneficiaryId),
        ),
      )
      .orderBy(desc(schema.transfers.createdAt), desc(schema.transfers.id))
      .limit(normalizeRecentTransferLimit(options.recentTransferLimit)),
  ]);

  return {
    ...toBeneficiaryView(row),
    linkedRule: linkedRule ? toLinkedRuleView(linkedRule) : null,
    recentTransfers: transfers.map(toTransferSummaryView),
  };
}

/**
 * Edit supported Beneficiary details. Any bank code or account number change
 * re-runs provider account resolution before persisting the new masked and
 * encrypted account details.
 */
export async function updateBeneficiary(
  input: UpdateBeneficiaryServiceInput,
  options: BeneficiaryServiceOptions = {},
): Promise<BeneficiaryDetailView> {
  assertUserId(input.userId);
  assertBeneficiaryId(input.beneficiaryId);
  const db = getDb();

  const [existing] = await db
    .select()
    .from(schema.beneficiaries)
    .where(
      and(
        eq(schema.beneficiaries.id, input.beneficiaryId),
        eq(schema.beneficiaries.userId, input.userId),
        isNull(schema.beneficiaries.deletedAt),
      ),
    )
    .limit(1);
  if (!existing) {
    throw new BeneficiaryError(
      404,
      "BENEFICIARY_NOT_FOUND",
      "Beneficiary not found.",
    );
  }

  const updates: Partial<typeof schema.beneficiaries.$inferInsert> = {};
  if (input.name !== undefined) updates.name = input.name.trim();
  if (input.category !== undefined) updates.category = input.category;
  if (input.narration !== undefined) {
    updates.narration = normalizeNarration(input.narration);
  }

  if (input.bankCode !== undefined || input.accountNumber !== undefined) {
    let accountNumber = input.accountNumber;
    if (accountNumber === undefined) {
      try {
        accountNumber = revealBeneficiaryAccountNumber(
          existing.accountNumberEncrypted,
        );
      } catch {
        throw new BeneficiaryError(
          409,
          "BENEFICIARY_ACCOUNT_UNAVAILABLE",
          "The saved beneficiary account number cannot be revalidated.",
        );
      }
    }

    const resolved = await resolveAndProtectBeneficiaryAccount({
      bankCode: input.bankCode ?? existing.bankCode,
      accountNumber,
      provider: options.provider,
    });
    updates.bankCode = resolved.bankCode;
    updates.bankName = resolved.bankName;
    updates.accountNumberMasked = resolved.accountNumberMasked;
    updates.accountNumberEncrypted = resolved.accountNumberEncrypted;
    updates.accountName = resolved.accountName;
    updates.resolvedAt = resolved.resolvedAt;
  }

  if (Object.keys(updates).length === 0) {
    throw new BeneficiaryError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { form: "Provide at least one field to update." },
    );
  }

  await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(schema.beneficiaries)
      .where(
        and(
          eq(schema.beneficiaries.id, input.beneficiaryId),
          eq(schema.beneficiaries.userId, input.userId),
          isNull(schema.beneficiaries.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!locked) {
      throw new BeneficiaryError(
        404,
        "BENEFICIARY_NOT_FOUND",
        "Beneficiary not found.",
      );
    }

    const now = new Date();
    await tx
      .update(schema.beneficiaries)
      .set({ ...updates, updatedAt: now })
      .where(eq(schema.beneficiaries.id, locked.id));
    await writeAuditLog(tx, {
      actorType: "user",
      actorId: input.userId,
      action: "beneficiary.updated",
      entityType: "beneficiary",
      entityId: locked.id,
      metadata: {
        changedFields: Object.keys(updates),
        revalidatedAccount:
          input.bankCode !== undefined || input.accountNumber !== undefined,
      },
    });
  });

  return getBeneficiaryDetail(input.userId, input.beneficiaryId);
}

/**
 * Soft-delete a Beneficiary. Historical transfers and execution snapshots
 * remain intact; a live split rule must be removed/reconfigured first.
 */
export async function deleteBeneficiary(
  userId: string,
  beneficiaryId: string,
): Promise<DeletedBeneficiaryView> {
  assertUserId(userId);
  assertBeneficiaryId(beneficiaryId);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [beneficiary] = await tx
      .select()
      .from(schema.beneficiaries)
      .where(
        and(
          eq(schema.beneficiaries.id, beneficiaryId),
          eq(schema.beneficiaries.userId, userId),
          isNull(schema.beneficiaries.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!beneficiary) {
      throw new BeneficiaryError(
        404,
        "BENEFICIARY_NOT_FOUND",
        "Beneficiary not found.",
      );
    }

    const [linkedRule] = await tx
      .select({ id: schema.splitRules.id })
      .from(schema.splitRules)
      .where(
        and(
          eq(schema.splitRules.userId, userId),
          eq(schema.splitRules.beneficiaryId, beneficiaryId),
          isNull(schema.splitRules.deletedAt),
        ),
      )
      .limit(1);
    if (linkedRule) {
      throw new BeneficiaryError(
        409,
        "BENEFICIARY_HAS_LINKED_RULE",
        "Delete or reconfigure the linked split rule before removing this beneficiary.",
        { ruleId: "This beneficiary still has a linked split rule." },
      );
    }

    const now = new Date();
    const [deleted] = await tx
      .update(schema.beneficiaries)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(schema.beneficiaries.id, beneficiary.id))
      .returning();

    await writeAuditLog(tx, {
      actorType: "user",
      actorId: userId,
      action: "beneficiary.deleted",
      entityType: "beneficiary",
      entityId: beneficiary.id,
      metadata: {
        name: beneficiary.name,
        category: beneficiary.category,
        bankCode: beneficiary.bankCode,
      },
    });

    return {
      id: deleted.id,
      deletedAt: (deleted.deletedAt ?? now).toISOString(),
    };
  });
}
