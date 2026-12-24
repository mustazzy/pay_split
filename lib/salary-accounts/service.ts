import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { decryptIdentifier } from "@/lib/crypto/encryption";
import { HePaidError } from "@/lib/hepaid/errors";
import {
  getHePaidProvider,
  type HePaidProvider,
} from "@/lib/hepaid/provider";
import type {
  HePaidCreateVirtualAccountInput,
  HePaidVirtualAccount,
  HePaidVirtualAccountIdentityInput,
} from "@/lib/hepaid/virtual-accounts";
import { requireEligibleFinancialUser } from "@/lib/kyc/eligibility";
import { writeAuditLog } from "@/lib/security/audit";
import { SalaryAccountError } from "./errors";
import type {
  SalaryAccountStatus,
  SalaryAccountView,
} from "./view-types";

export type { SalaryAccountStatus, SalaryAccountView } from "./view-types";

type SalaryAccountRow = typeof schema.salaryAccounts.$inferSelect;

const STATUS_LABELS: Record<SalaryAccountStatus, string> = {
  pending: "Setting up",
  active: "Ready",
  failed: "Setup failed",
  deallocated: "Closed",
};

const FAILURE_MESSAGES: Record<string, string> = {
  identity_required:
    "We need your BVN or NIN from identity verification before we can set up your salary account.",
  gateway_refused:
    "The bank couldn't open your salary account. Please try again.",
  no_gateway_available:
    "Salary accounts are temporarily unavailable. Please try again shortly.",
  product_disabled:
    "Salary accounts aren't available right now. Please try again later.",
  virtual_accounts_not_available_for_split:
    "Salary accounts aren't available right now. Please try again later.",
  validation_failed:
    "We couldn't set up your salary account. Please try again.",
};

const BUSINESS_REFUSAL_CODES = new Set([
  "identity_required",
  "gateway_refused",
  "no_gateway_available",
  "product_disabled",
  "virtual_accounts_not_available_for_split",
  "validation_failed",
]);

const RETRYABLE_PROVIDER_CODES = new Set([
  "timeout",
  "network_error",
  "rate_limited",
  "internal_error",
  "gateway_unavailable",
  "idempotency_in_progress",
]);

export interface ProvisionSalaryAccountResult {
  salaryAccount: SalaryAccountView;
  created: boolean;
  retried: boolean;
}

export interface SalaryAccountServiceOptions {
  provider?: HePaidProvider;
}

interface ProvisioningContext {
  userId: string;
  email: string;
  fullName: string;
  identity: HePaidVirtualAccountIdentityInput;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseAttempt(row: Pick<SalaryAccountRow, "metadata">): number {
  if (!isRecord(row.metadata)) return 1;
  const attempt = row.metadata.attempt;
  return typeof attempt === "number" &&
    Number.isInteger(attempt) &&
    attempt >= 1
    ? attempt
    : 1;
}

function referenceForAttempt(userId: string, attempt: number): string {
  return attempt <= 1 ? `salary_${userId}` : `salary_${userId}:${attempt}`;
}

function idempotencyKeyForReference(reference: string): string {
  return `salary-account:${reference}`;
}

function failureMessage(reason: string | null): string | null {
  if (!reason) return null;
  return (
    FAILURE_MESSAGES[reason] ??
    "We couldn't set up your salary account. Please try again."
  );
}

export function toSalaryAccountView(
  row: SalaryAccountRow,
): SalaryAccountView {
  return {
    id: row.id,
    status: row.status,
    statusLabel: STATUS_LABELS[row.status],
    currency: row.currency,
    bankCode: row.bankCode,
    bankName: row.bankName,
    accountNumber: row.accountNumber,
    accountName: row.accountName,
    failureReason: row.failureReason,
    failureMessage: failureMessage(row.failureReason),
    canRetry: row.status === "failed",
    provisionedAt: row.provisionedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapProviderStatus(
  status: HePaidVirtualAccount["status"],
): SalaryAccountStatus {
  switch (status) {
    case "Active":
      return "active";
    case "Failed":
      return "failed";
    case "Deallocated":
      return "deallocated";
    case "Pending":
    default:
      return "pending";
  }
}

function mapProviderError(error: HePaidError): SalaryAccountError {
  if (error.code === "not_configured") {
    return new SalaryAccountError(
      503,
      "SALARY_ACCOUNT_UNAVAILABLE",
      "Salary accounts are temporarily unavailable. Please try again later.",
    );
  }
  if (error.retryable || RETRYABLE_PROVIDER_CODES.has(error.code)) {
    return new SalaryAccountError(
      503,
      "SALARY_ACCOUNT_PROVIDER_UNAVAILABLE",
      "We couldn't reach the salary account provider. Please try again.",
      undefined,
      error.retryAfterSeconds ?? undefined,
    );
  }
  return new SalaryAccountError(
    502,
    "SALARY_ACCOUNT_PROVIDER_ERROR",
    "We couldn't set up your salary account right now. Please try again later.",
  );
}

async function getAccountByUserId(
  db: Database,
  userId: string,
): Promise<SalaryAccountRow | undefined> {
  const [row] = await db
    .select()
    .from(schema.salaryAccounts)
    .where(eq(schema.salaryAccounts.userId, userId))
    .limit(1);
  return row;
}

async function loadProvisioningContext(
  db: Database,
  userId: string,
): Promise<ProvisioningContext> {
  const [user] = await db
    .select({
      id: schema.users.id,
      email: schema.users.email,
      firstName: schema.users.firstName,
      lastName: schema.users.lastName,
      name: schema.users.name,
    })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!user) {
    throw new SalaryAccountError(404, "NOT_FOUND", "Account not found.");
  }

  const [kyc] = await db
    .select()
    .from(schema.kycVerifications)
    .where(
      and(
        eq(schema.kycVerifications.userId, userId),
        eq(schema.kycVerifications.status, "approved"),
        inArray(schema.kycVerifications.idType, ["bvn", "nin"]),
      ),
    )
    .orderBy(
      desc(schema.kycVerifications.createdAt),
      desc(schema.kycVerifications.id),
    )
    .limit(1);

  if (!kyc || (kyc.idType !== "bvn" && kyc.idType !== "nin")) {
    throw new SalaryAccountError(
      409,
      "IDENTITY_REQUIRED",
      "Verify your BVN or NIN before setting up your salary account.",
    );
  }

  let identifier: string;
  try {
    identifier = decryptIdentifier(kyc.encryptedIdentifier);
  } catch {
    throw new SalaryAccountError(
      409,
      "IDENTITY_REQUIRED",
      "Verify your BVN or NIN before setting up your salary account.",
    );
  }
  if (!/^\d{11}$/.test(identifier)) {
    throw new SalaryAccountError(
      409,
      "IDENTITY_REQUIRED",
      "Verify your BVN or NIN before setting up your salary account.",
    );
  }

  const fullName =
    `${user.firstName} ${user.lastName}`.trim() || user.name || "PaySplit user";

  return {
    userId: user.id,
    email: user.email,
    fullName,
    identity: {
      type: kyc.idType === "bvn" ? "Bvn" : "Nin",
      number: identifier,
    },
  };
}

function buildProviderInput(
  context: ProvisioningContext,
  reference: string,
): HePaidCreateVirtualAccountInput {
  return {
    reference,
    customer: {
      email: context.email,
      name: context.fullName,
      externalId: context.userId,
    },
    accountName: context.fullName.slice(0, 100),
    currency: "NGN",
    identity: context.identity,
  };
}

function mergedMetadata(
  row: Pick<SalaryAccountRow, "metadata">,
  attempt: number,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const existing = isRecord(row.metadata) ? row.metadata : {};
  return { ...existing, ...extra, attempt };
}

async function writeSalaryAccountAudit(
  db: Database,
  input: {
    userId: string;
    accountId: string;
    action: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await writeAuditLog(db, {
    actorType: "user",
    actorId: input.userId,
    action: input.action,
    entityType: "salary_account",
    entityId: input.accountId,
    metadata: input.metadata,
  });
}

async function applyProviderAccount(
  db: Database,
  row: SalaryAccountRow,
  dto: HePaidVirtualAccount,
  attempt: number,
  userId: string,
): Promise<SalaryAccountRow> {
  if (dto.status === "Active" && dto.accounts.length === 0) {
    throw new SalaryAccountError(
      502,
      "SALARY_ACCOUNT_PROVIDER_ERROR",
      "We couldn't set up your salary account right now. Please try again later.",
    );
  }

  const status = mapProviderStatus(dto.status);
  const primary = dto.accounts[0] ?? null;
  const now = new Date();
  const failureReason = status === "failed" ? "gateway_refused" : null;
  const metadata = mergedMetadata(row, attempt, {
    mode: dto.mode,
    gateway: dto.gateway,
  });

  const [updated] = await db
    .update(schema.salaryAccounts)
    .set({
      providerAccountId: dto.id,
      currency: dto.currency || row.currency,
      bankCode: primary?.bankCode ?? null,
      bankName: primary?.bankName ?? null,
      accountNumber: primary?.accountNumber ?? null,
      accountName: primary?.accountName ?? dto.accountName ?? null,
      status,
      failureReason,
      metadata,
      provisionedAt:
        status === "active" ? (row.provisionedAt ?? now) : row.provisionedAt,
      updatedAt: now,
    })
    .where(eq(schema.salaryAccounts.id, row.id))
    .returning();

  if (!updated) {
    throw new SalaryAccountError(
      404,
      "NOT_FOUND",
      "Salary account not found.",
    );
  }

  const action =
    status === "active"
      ? "salary_account.provisioned"
      : status === "failed"
        ? "salary_account.provision_failed"
        : status === "deallocated"
          ? "salary_account.deallocated"
          : "salary_account.provision_pending";

  await writeSalaryAccountAudit(db, {
    userId,
    accountId: updated.id,
    action,
    metadata: {
      attempt,
      status,
      ...(updated.bankName ? { bankName: updated.bankName } : {}),
      ...(updated.accountNumber
        ? { accountLast4: updated.accountNumber.slice(-4) }
        : {}),
      ...(failureReason ? { failureReason } : {}),
    },
  });

  return updated;
}

async function markAccountFailed(
  db: Database,
  row: SalaryAccountRow,
  failureReason: string,
  attempt: number,
  userId: string,
): Promise<SalaryAccountRow> {
  const now = new Date();
  const [updated] = await db
    .update(schema.salaryAccounts)
    .set({
      providerAccountId: null,
      bankCode: null,
      bankName: null,
      accountNumber: null,
      accountName: null,
      status: "failed",
      failureReason,
      provisionedAt: null,
      metadata: mergedMetadata(row, attempt),
      updatedAt: now,
    })
    .where(eq(schema.salaryAccounts.id, row.id))
    .returning();

  if (!updated) {
    throw new SalaryAccountError(
      404,
      "NOT_FOUND",
      "Salary account not found.",
    );
  }

  await writeSalaryAccountAudit(db, {
    userId,
    accountId: updated.id,
    action: "salary_account.provision_failed",
    metadata: { attempt, status: "failed", failureReason },
  });

  return updated;
}

async function handleCreateError(
  db: Database,
  row: SalaryAccountRow,
  error: HePaidError,
  context: ProvisioningContext,
  provider: HePaidProvider,
  attempt: number,
  resultFlags: { created: boolean; retried: boolean },
): Promise<ProvisionSalaryAccountResult> {
  if (error.code === "duplicate_reference") {
    try {
      const existing = await provider.getVirtualAccount(row.providerReference);
      const updated = await applyProviderAccount(
        db,
        row,
        existing,
        attempt,
        context.userId,
      );
      return {
        salaryAccount: toSalaryAccountView(updated),
        ...resultFlags,
      };
    } catch (lookupError) {
      if (lookupError instanceof SalaryAccountError) throw lookupError;
      if (lookupError instanceof HePaidError) {
        throw mapProviderError(lookupError);
      }
      throw lookupError;
    }
  }

  if (BUSINESS_REFUSAL_CODES.has(error.code)) {
    const failed = await markAccountFailed(
      db,
      row,
      error.code,
      attempt,
      context.userId,
    );
    return { salaryAccount: toSalaryAccountView(failed), ...resultFlags };
  }

  throw mapProviderError(error);
}

async function createAttempt(
  db: Database,
  row: SalaryAccountRow,
  context: ProvisioningContext,
  provider: HePaidProvider,
  attempt: number,
  resultFlags: { created: boolean; retried: boolean },
): Promise<ProvisionSalaryAccountResult> {
  const input = buildProviderInput(context, row.providerReference);
  try {
    const dto = await provider.createVirtualAccount(
      input,
      idempotencyKeyForReference(row.providerReference),
    );
    const updated = await applyProviderAccount(
      db,
      row,
      dto,
      attempt,
      context.userId,
    );
    return { salaryAccount: toSalaryAccountView(updated), ...resultFlags };
  } catch (error) {
    if (error instanceof SalaryAccountError) throw error;
    if (error instanceof HePaidError) {
      return handleCreateError(
        db,
        row,
        error,
        context,
        provider,
        attempt,
        resultFlags,
      );
    }
    throw error;
  }
}

async function syncPendingAccount(
  db: Database,
  row: SalaryAccountRow,
  context: ProvisioningContext,
  provider: HePaidProvider,
  attempt: number,
): Promise<ProvisionSalaryAccountResult> {
  try {
    const dto = await provider.getVirtualAccount(row.providerReference);
    const updated = await applyProviderAccount(
      db,
      row,
      dto,
      attempt,
      context.userId,
    );
    return {
      salaryAccount: toSalaryAccountView(updated),
      created: false,
      retried: false,
    };
  } catch (error) {
    if (error instanceof SalaryAccountError) throw error;
    if (error instanceof HePaidError) {
      if (error.code === "not_found") {
        // The earlier request may never have reached HePaid (e.g. a timeout).
        // Replaying with the same deterministic reference and Idempotency-Key
        // is safe: HePaid returns the stored response if it already ran.
        return createAttempt(db, row, context, provider, attempt, {
          created: false,
          retried: false,
        });
      }
      throw mapProviderError(error);
    }
    throw error;
  }
}

/**
 * Return the session user's salary account. When `refresh` is true and the
 * account is still pending, ask HePaid for its latest state and persist it.
 * Provider outages leave the stored state intact rather than failing reads.
 */
export async function getSalaryAccountForUser(
  userId: string,
  options: { refresh?: boolean; provider?: HePaidProvider } = {},
): Promise<SalaryAccountView | null> {
  const db = getDb();
  const row = await getAccountByUserId(db, userId);
  if (!row) return null;

  if (options.refresh && row.status === "pending") {
    const provider = options.provider ?? getHePaidProvider();
    try {
      const dto = await provider.getVirtualAccount(row.providerReference);
      const updated = await applyProviderAccount(
        db,
        row,
        dto,
        parseAttempt(row),
        userId,
      );
      return toSalaryAccountView(updated);
    } catch {
      return toSalaryAccountView(row);
    }
  }

  return toSalaryAccountView(row);
}

/**
 * Provision the user's dedicated salary account via HePaid.
 *
 * - Requires approved KYC and a decrypted BVN/NIN from the approved check.
 * - One row per user (`UNIQUE(user_id)`); repeat calls return the same account.
 * - Deterministic provider reference + Idempotency-Key make retries safe.
 * - Pending accounts are refreshed from HePaid; failed accounts retry with a
 *   new attempt reference; provider outages keep the row pending for retry.
 */
export async function provisionSalaryAccount(
  userId: string,
  options: SalaryAccountServiceOptions = {},
): Promise<ProvisionSalaryAccountResult> {
  await requireEligibleFinancialUser(userId);

  const db = getDb();
  const provider = options.provider ?? getHePaidProvider();
  const context = await loadProvisioningContext(db, userId);

  let row = await getAccountByUserId(db, userId);

  if (!row) {
    const reference = referenceForAttempt(userId, 1);
    const [inserted] = await db
      .insert(schema.salaryAccounts)
      .values({
        userId,
        provider: "hepaid",
        providerReference: reference,
        currency: "NGN",
        status: "pending",
        metadata: { attempt: 1 },
      })
      .onConflictDoNothing({ target: schema.salaryAccounts.userId })
      .returning();

    if (inserted) {
      await writeSalaryAccountAudit(db, {
        userId,
        accountId: inserted.id,
        action: "salary_account.provisioning_started",
        metadata: { attempt: 1 },
      });
      return createAttempt(db, inserted, context, provider, 1, {
        created: true,
        retried: false,
      });
    }

    row = await getAccountByUserId(db, userId);
    if (!row) {
      throw new SalaryAccountError(
        500,
        "INTERNAL_ERROR",
        "Unable to start salary account setup.",
      );
    }
  }

  const attempt = parseAttempt(row);

  if (row.status === "active") {
    return {
      salaryAccount: toSalaryAccountView(row),
      created: false,
      retried: false,
    };
  }

  if (row.status === "deallocated") {
    throw new SalaryAccountError(
      409,
      "SALARY_ACCOUNT_CLOSED",
      "This salary account is closed and can't be reopened.",
    );
  }

  if (row.status === "pending") {
    return syncPendingAccount(db, row, context, provider, attempt);
  }

  // Failed: start a new provider attempt with a fresh reference while keeping
  // the single salary_accounts row for this user.
  const nextAttempt = attempt + 1;
  const nextReference = referenceForAttempt(userId, nextAttempt);
  const [updated] = await db
    .update(schema.salaryAccounts)
    .set({
      providerReference: nextReference,
      providerAccountId: null,
      bankCode: null,
      bankName: null,
      accountNumber: null,
      accountName: null,
      status: "pending",
      failureReason: null,
      provisionedAt: null,
      metadata: { attempt: nextAttempt },
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.salaryAccounts.id, row.id),
        eq(schema.salaryAccounts.status, "failed"),
      ),
    )
    .returning();

  if (!updated) {
    const latest = await getAccountByUserId(db, userId);
    if (!latest) {
      throw new SalaryAccountError(
        404,
        "NOT_FOUND",
        "Salary account not found.",
      );
    }
    if (latest.status === "active") {
      return {
        salaryAccount: toSalaryAccountView(latest),
        created: false,
        retried: false,
      };
    }
    if (latest.status === "pending") {
      return syncPendingAccount(
        db,
        latest,
        context,
        provider,
        parseAttempt(latest),
      );
    }
    if (latest.status === "failed") {
      return {
        salaryAccount: toSalaryAccountView(latest),
        created: false,
        retried: false,
      };
    }
    throw new SalaryAccountError(
      409,
      "SALARY_ACCOUNT_CLOSED",
      "This salary account is closed and can't be reopened.",
    );
  }

  await writeSalaryAccountAudit(db, {
    userId,
    accountId: updated.id,
    action: "salary_account.retry_started",
    metadata: { attempt: nextAttempt },
  });

  return createAttempt(db, updated, context, provider, nextAttempt, {
    created: false,
    retried: true,
  });
}
