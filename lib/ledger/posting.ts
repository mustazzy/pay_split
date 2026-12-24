import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import { ledgerExecutor, withLedgerTransaction, type LedgerExecutor, type LedgerTx } from "./db";
import { LedgerError } from "./errors";
import type {
  LedgerEntryInput,
  LedgerEntryRow,
  LedgerTransactionRow,
  PostLedgerTransactionInput,
  PostLedgerTransactionResult,
  ReverseLedgerTransactionInput,
  ReverseLedgerTransactionResult,
} from "./types";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURRENCY_RE = /^[A-Z]{3}$/;
const CREATABLE_STATUSES = new Set(["pending", "processing", "succeeded"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeReference(value: unknown): string {
  if (typeof value !== "string") {
    throw new LedgerError("INVALID_REFERENCE", "A reference is required.");
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new LedgerError("INVALID_REFERENCE", "A reference is required.");
  }
  return trimmed;
}

function normalizeOptionalKey(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new LedgerError(
      "INVALID_REFERENCE",
      "Idempotency key must be a string.",
    );
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function normalizeUserId(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new LedgerError("INVALID_INPUT", "A user id is required.");
  }
  return value;
}

function normalizeCurrency(value: unknown): string {
  if (typeof value !== "string" || !CURRENCY_RE.test(value)) {
    throw new LedgerError(
      "INVALID_INPUT",
      "Currency must be a 3-letter ISO code.",
    );
  }
  return value;
}

function normalizeDescription(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new LedgerError("INVALID_INPUT", "Description must be a string.");
  }
  return value;
}

function normalizeMetadata(
  value: unknown,
): Record<string, unknown> | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) {
    throw new LedgerError("INVALID_METADATA", "Metadata must be an object.");
  }
  return value;
}

function normalizeOptionalUuid(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new LedgerError("INVALID_INPUT", `${field} must be a UUID.`);
  }
  return value;
}

function assertPositiveMinor(value: unknown, label: string): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value <= 0
  ) {
    throw new LedgerError(
      "INVALID_AMOUNT",
      `${label} must be a positive integer in minor units.`,
    );
  }
  return value;
}

function normalizeEntries(value: unknown): LedgerEntryInput[] {
  if (!Array.isArray(value)) {
    throw new LedgerError(
      "INVALID_ENTRY",
      "Transaction entries must be an array.",
    );
  }
  if (value.length < 2) {
    throw new LedgerError(
      "MIN_ENTRIES",
      "A ledger transaction requires at least two entries.",
    );
  }

  let debitTotal = 0;
  let creditTotal = 0;
  const entries: LedgerEntryInput[] = [];

  for (const raw of value) {
    if (!isRecord(raw)) {
      throw new LedgerError("INVALID_ENTRY", "Each entry must be an object.");
    }
    const accountId = raw.accountId;
    if (typeof accountId !== "string" || !UUID_RE.test(accountId)) {
      throw new LedgerError(
        "INVALID_ENTRY",
        "Each entry requires a valid ledger account id.",
      );
    }
    const direction = raw.direction;
    if (direction !== "debit" && direction !== "credit") {
      throw new LedgerError(
        "INVALID_ENTRY",
        "Entry direction must be debit or credit.",
      );
    }
    const amountMinor = assertPositiveMinor(raw.amountMinor, "Entry amount");
    if (direction === "debit") {
      debitTotal += amountMinor;
      if (!Number.isSafeInteger(debitTotal)) {
        throw new LedgerError(
          "INVALID_AMOUNT",
          "Transaction total exceeds the safe integer range.",
        );
      }
    } else {
      creditTotal += amountMinor;
      if (!Number.isSafeInteger(creditTotal)) {
        throw new LedgerError(
          "INVALID_AMOUNT",
          "Transaction total exceeds the safe integer range.",
        );
      }
    }
    entries.push({ accountId, direction, amountMinor });
  }

  if (debitTotal !== creditTotal) {
    throw new LedgerError(
      "UNBALANCED_TRANSACTION",
      `Ledger transaction is unbalanced: debits=${debitTotal}, credits=${creditTotal}.`,
    );
  }

  return entries;
}

function entrySignature(entry: {
  accountId: string;
  direction: string;
  amountMinor: number;
}): string {
  return `${entry.accountId}|${entry.direction}|${entry.amountMinor}`;
}

function sortedEntrySignatures(
  entries: ReadonlyArray<{
    accountId: string;
    direction: string;
    amountMinor: number;
  }>,
): string[] {
  return entries.map(entrySignature).sort();
}

function sameStringArray(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function stableStringify(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
    .join(",")}}`;
}

async function getEntries(
  executor: LedgerExecutor,
  transactionId: string,
): Promise<LedgerEntryRow[]> {
  return executor
    .select()
    .from(schema.ledgerEntries)
    .where(eq(schema.ledgerEntries.transactionId, transactionId))
    .orderBy(
      schema.ledgerEntries.createdAt,
      schema.ledgerEntries.id,
    );
}

interface ComparablePosting {
  reference: string;
  idempotencyKey: string | null;
  type: string;
  userId: string;
  amountMinor: number;
  currency: string;
  description: string | null;
  salaryPaymentId: string | null;
  splitExecutionId: string | null;
  splitAllocationId: string | null;
  transferId: string | null;
  metadata: Record<string, unknown> | null;
}

function assertSamePosting(
  existing: LedgerTransactionRow,
  existingEntries: LedgerEntryRow[],
  expected: ComparablePosting,
  expectedEntries: LedgerEntryInput[],
): void {
  const sameFields =
    existing.reference === expected.reference &&
    (existing.idempotencyKey ?? null) === expected.idempotencyKey &&
    existing.type === expected.type &&
    existing.userId === expected.userId &&
    existing.amountMinor === expected.amountMinor &&
    existing.currency === expected.currency &&
    (existing.description ?? null) === expected.description &&
    (existing.salaryPaymentId ?? null) === expected.salaryPaymentId &&
    (existing.splitExecutionId ?? null) === expected.splitExecutionId &&
    (existing.splitAllocationId ?? null) === expected.splitAllocationId &&
    (existing.transferId ?? null) === expected.transferId &&
    stableStringify(existing.metadata ?? null) ===
      stableStringify(expected.metadata);

  const sameEntries = sameStringArray(
    sortedEntrySignatures(existingEntries),
    sortedEntrySignatures(expectedEntries),
  );

  if (!sameFields || !sameEntries) {
    throw new LedgerError(
      "IDEMPOTENCY_CONFLICT",
      "A ledger transaction with this reference or idempotency key already exists with a different payload.",
      409,
    );
  }
}

export async function postLedgerTransaction(
  input: PostLedgerTransactionInput,
  options: { tx?: LedgerTx } = {},
): Promise<PostLedgerTransactionResult> {
  if (!input || typeof input !== "object") {
    throw new LedgerError("INVALID_INPUT", "Transaction details are required.");
  }

  const reference = normalizeReference(input.reference);
  const idempotencyKey = normalizeOptionalKey(input.idempotencyKey);
  const inputType: string = input.type;
  if (
    !schema.ledgerTxTypeEnum.enumValues.includes(input.type) ||
    inputType === "reversal"
  ) {
    throw new LedgerError(
      "INVALID_TRANSACTION_TYPE",
      inputType === "reversal"
        ? "Use reverseLedgerTransaction to post reversals."
        : "Invalid ledger transaction type.",
    );
  }
  const status = input.status ?? "succeeded";
  if (!CREATABLE_STATUSES.has(status)) {
    throw new LedgerError(
      "INVALID_STATUS",
      "New ledger transactions can only be pending, processing or succeeded.",
    );
  }
  const currency = normalizeCurrency(input.currency ?? "NGN");
  const amountMinor = assertPositiveMinor(
    input.amountMinor,
    "Transaction amount",
  );
  const userId = normalizeUserId(input.userId);
  const description = normalizeDescription(input.description);
  const metadata = normalizeMetadata(input.metadata);
  const salaryPaymentId = normalizeOptionalUuid(
    input.salaryPaymentId,
    "salaryPaymentId",
  );
  const splitExecutionId = normalizeOptionalUuid(
    input.splitExecutionId,
    "splitExecutionId",
  );
  const splitAllocationId = normalizeOptionalUuid(
    input.splitAllocationId,
    "splitAllocationId",
  );
  const transferId = normalizeOptionalUuid(input.transferId, "transferId");
  const entries = normalizeEntries(input.entries);

  return withLedgerTransaction(async (tx) => {
    const executor = ledgerExecutor(tx);

    const [user] = await executor
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .limit(1);
    if (!user) {
      throw new LedgerError("USER_NOT_FOUND", "User not found.", 404);
    }

    const accountIds = [...new Set(entries.map((entry) => entry.accountId))];
    const accounts = await executor
      .select()
      .from(schema.ledgerAccounts)
      .where(inArray(schema.ledgerAccounts.id, accountIds));
    const accountById = new Map(accounts.map((account) => [account.id, account]));
    if (accountById.size !== accountIds.length) {
      const missing = accountIds.find((id) => !accountById.has(id));
      throw new LedgerError(
        "ACCOUNT_NOT_FOUND",
        `Ledger account not found${missing ? `: ${missing}` : ""}.`,
        404,
      );
    }
    for (const entry of entries) {
      const account = accountById.get(entry.accountId)!;
      if (account.currency !== currency) {
        throw new LedgerError(
          "CURRENCY_MISMATCH",
          `Ledger account ${account.code} uses ${account.currency}, not ${currency}.`,
        );
      }
    }

    const now = new Date();
    const values = {
      reference,
      idempotencyKey,
      type: input.type,
      status,
      userId,
      amountMinor,
      currency,
      description,
      salaryPaymentId,
      splitExecutionId,
      splitAllocationId,
      transferId,
      metadata,
      createdAt: now,
      updatedAt: now,
      postedAt: status === "succeeded" ? now : null,
      completedAt: status === "succeeded" ? now : null,
    };

    const [created] = await executor
      .insert(schema.ledgerTransactions)
      .values(values)
      .onConflictDoNothing()
      .returning();

    if (created) {
      const insertedEntries = await executor
        .insert(schema.ledgerEntries)
        .values(
          entries.map((entry) => ({
            transactionId: created.id,
            accountId: entry.accountId,
            direction: entry.direction,
            amountMinor: entry.amountMinor,
            createdAt: now,
          })),
        )
        .returning();
      return { transaction: created, entries: insertedEntries, created: true };
    }

    let [existing] = await executor
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.reference, reference))
      .limit(1);
    if (!existing && idempotencyKey) {
      [existing] = await executor
        .select()
        .from(schema.ledgerTransactions)
        .where(
          and(
            eq(schema.ledgerTransactions.type, input.type),
            eq(schema.ledgerTransactions.idempotencyKey, idempotencyKey),
          ),
        )
        .limit(1);
    }
    if (!existing) {
      throw new LedgerError(
        "IDEMPOTENCY_CONFLICT",
        "Ledger transaction could not be created or replayed.",
        409,
      );
    }

    const existingEntries = await getEntries(executor, existing.id);
    assertSamePosting(
      existing,
      existingEntries,
      {
        reference,
        idempotencyKey,
        type: input.type,
        userId,
        amountMinor,
        currency,
        description,
        salaryPaymentId,
        splitExecutionId,
        splitAllocationId,
        transferId,
        metadata,
      },
      entries,
    );
    return { transaction: existing, entries: existingEntries, created: false };
  }, options.tx);
}

export async function reverseLedgerTransaction(
  input: ReverseLedgerTransactionInput,
  options: { tx?: LedgerTx } = {},
): Promise<ReverseLedgerTransactionResult> {
  if (!input || typeof input !== "object") {
    throw new LedgerError(
      "INVALID_INPUT",
      "Reversal details are required.",
    );
  }

  const transactionId =
    input.transactionId === undefined || input.transactionId === null
      ? null
      : normalizeOptionalUuid(input.transactionId, "transactionId");
  const originalReference =
    input.originalReference === undefined || input.originalReference === null
      ? null
      : normalizeReference(input.originalReference);
  if (!transactionId && !originalReference) {
    throw new LedgerError(
      "INVALID_INPUT",
      "Provide a transaction id or original reference to reverse.",
    );
  }
  const requestedReversalReference =
    input.reference === undefined || input.reference === null
      ? null
      : normalizeReference(input.reference);
  const idempotencyKey = normalizeOptionalKey(input.idempotencyKey);
  const customDescription = normalizeDescription(input.description);
  const metadata = normalizeMetadata(input.metadata);

  return withLedgerTransaction(async (tx) => {
    const executor = ledgerExecutor(tx);

    const lookupCondition =
      transactionId && originalReference
        ? and(
            eq(schema.ledgerTransactions.id, transactionId),
            eq(schema.ledgerTransactions.reference, originalReference),
          )
        : transactionId
          ? eq(schema.ledgerTransactions.id, transactionId)
          : eq(schema.ledgerTransactions.reference, originalReference!);

    const [original] = await executor
      .select()
      .from(schema.ledgerTransactions)
      .where(lookupCondition)
      .limit(1)
      .for("update");
    if (!original) {
      throw new LedgerError(
        "TRANSACTION_NOT_FOUND",
        "Ledger transaction not found.",
        404,
      );
    }

    const reversalReference =
      requestedReversalReference ?? `rev:${original.reference}`;

    const [existingByReference] = await executor
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.reference, reversalReference))
      .limit(1);
    if (existingByReference) {
      if (
        existingByReference.type === "reversal" &&
        existingByReference.reversesTransactionId === original.id
      ) {
        const entries = await getEntries(executor, existingByReference.id);
        return {
          original,
          reversal: existingByReference,
          entries,
          created: false,
        };
      }
      throw new LedgerError(
        "IDEMPOTENCY_CONFLICT",
        "A ledger transaction with this reversal reference already exists with a different payload.",
        409,
      );
    }

    if (original.status === "reversed") {
      throw new LedgerError(
        "ALREADY_REVERSED",
        "This ledger transaction has already been reversed.",
        409,
      );
    }
    if (original.status !== "succeeded" || original.type === "reversal") {
      throw new LedgerError(
        "TRANSACTION_NOT_REVERSIBLE",
        "Only succeeded non-reversal ledger transactions can be reversed.",
        409,
      );
    }

    const originalEntries = await getEntries(executor, original.id);
    if (originalEntries.length < 2) {
      throw new LedgerError(
        "TRANSACTION_NOT_REVERSIBLE",
        "The original transaction does not have enough entries to reverse.",
        409,
      );
    }

    const now = new Date();
    const reversalMetadata: Record<string, unknown> = {
      ...(metadata ?? {}),
      originalReference: original.reference,
    };
    const [reversal] = await executor
      .insert(schema.ledgerTransactions)
      .values({
        reference: reversalReference,
        idempotencyKey,
        type: "reversal",
        status: "succeeded",
        userId: original.userId,
        amountMinor: original.amountMinor,
        currency: original.currency,
        description:
          customDescription ?? `Reversal of ${original.reference}`,
        salaryPaymentId: original.salaryPaymentId,
        splitExecutionId: original.splitExecutionId,
        splitAllocationId: original.splitAllocationId,
        transferId: original.transferId,
        reversesTransactionId: original.id,
        metadata: reversalMetadata,
        createdAt: now,
        updatedAt: now,
        postedAt: now,
        completedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (!reversal) {
      throw new LedgerError(
        "IDEMPOTENCY_CONFLICT",
        "A ledger transaction with this reversal reference or idempotency key already exists.",
        409,
      );
    }

    const reversalEntries = await executor
      .insert(schema.ledgerEntries)
      .values(
        originalEntries.map((entry) => {
          const flippedDirection: "debit" | "credit" =
            entry.direction === "debit" ? "credit" : "debit";
          return {
            transactionId: reversal.id,
            accountId: entry.accountId,
            direction: flippedDirection,
            amountMinor: entry.amountMinor,
            createdAt: now,
          };
        }),
      )
      .returning();

    const [updatedOriginal] = await executor
      .update(schema.ledgerTransactions)
      .set({ status: "reversed", reversedAt: now, updatedAt: now })
      .where(eq(schema.ledgerTransactions.id, original.id))
      .returning();
    if (!updatedOriginal) {
      throw new LedgerError(
        "TRANSACTION_NOT_FOUND",
        "Ledger transaction disappeared during reversal.",
        404,
      );
    }

    return {
      original: updatedOriginal,
      reversal,
      entries: reversalEntries,
      created: true,
    };
  }, options.tx);
}
