import "server-only";
import { and, eq } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import { ledgerExecutor, withLedgerTransaction, type LedgerTx } from "./db";
import { LedgerError } from "./errors";
import type {
  LedgerTransactionRow,
  LedgerTransactionStatus,
} from "./types";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Statuses a ledger transaction can move to through the transition service.
 * `reversed` is not here on purpose: a reversal must post opposite entries via
 * `reverseLedgerTransaction`.
 */
export const LEDGER_TRANSITION_TARGETS = [
  "processing",
  "succeeded",
  "failed",
] as const;

export type LedgerTransitionTarget =
  (typeof LEDGER_TRANSITION_TARGETS)[number];

/**
 * Allowed status changes. Terminal states (`failed`, `reversed`) never reopen.
 * A `succeeded` transaction can only leave that state by reversal.
 */
const ALLOWED_TRANSITIONS: Record<
  LedgerTransactionStatus,
  readonly LedgerTransactionStatus[]
> = {
  pending: ["processing", "succeeded", "failed"],
  processing: ["succeeded", "failed"],
  succeeded: [],
  failed: [],
  reversed: [],
};

export function canTransitionLedgerTransaction(
  from: LedgerTransactionStatus,
  to: LedgerTransactionStatus,
): boolean {
  return (ALLOWED_TRANSITIONS[from] ?? []).includes(to);
}

export function assertLedgerTransition(
  from: LedgerTransactionStatus,
  to: LedgerTransactionStatus,
): void {
  if (!canTransitionLedgerTransaction(from, to)) {
    throw new LedgerError(
      "INVALID_TRANSITION",
      `Ledger transaction cannot move from ${from} to ${to}.`,
      409,
    );
  }
}

export interface TransitionLedgerTransactionInput {
  transactionId?: string | null;
  reference?: string | null;
  to: LedgerTransitionTarget;
  reason?: string | null;
}

export interface TransitionLedgerTransactionResult {
  transaction: LedgerTransactionRow;
  previousStatus: LedgerTransactionStatus;
  changed: boolean;
}

function normalizeOptionalReference(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new LedgerError("INVALID_REFERENCE", "A reference is required.");
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new LedgerError("INVALID_REFERENCE", "A reference is required.");
  }
  return trimmed;
}

function normalizeOptionalUuid(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new LedgerError("INVALID_INPUT", "transactionId must be a UUID.");
  }
  return value;
}

function normalizeTarget(value: unknown): LedgerTransitionTarget {
  if (value === "reversed") {
    throw new LedgerError(
      "INVALID_TRANSITION",
      "Use reverseLedgerTransaction to reverse ledger transactions.",
      409,
    );
  }
  if (
    typeof value !== "string" ||
    !(LEDGER_TRANSITION_TARGETS as readonly string[]).includes(value)
  ) {
    throw new LedgerError(
      "INVALID_STATUS",
      "New status must be processing, succeeded or failed.",
    );
  }
  return value as LedgerTransitionTarget;
}

function normalizeReason(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new LedgerError("INVALID_INPUT", "Reason must be a string.");
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export async function transitionLedgerTransaction(
  input: TransitionLedgerTransactionInput,
  options: { tx?: LedgerTx } = {},
): Promise<TransitionLedgerTransactionResult> {
  if (!input || typeof input !== "object") {
    throw new LedgerError(
      "INVALID_INPUT",
      "Transition details are required.",
    );
  }

  const transactionId = normalizeOptionalUuid(input.transactionId);
  const reference = normalizeOptionalReference(input.reference);
  if (!transactionId && !reference) {
    throw new LedgerError(
      "INVALID_INPUT",
      "Provide a transaction id or reference to update.",
    );
  }
  const to = normalizeTarget(input.to);
  const reason = normalizeReason(input.reason);

  return withLedgerTransaction(async (tx) => {
    const executor = ledgerExecutor(tx);

    const lookup =
      transactionId && reference
        ? and(
            eq(schema.ledgerTransactions.id, transactionId),
            eq(schema.ledgerTransactions.reference, reference),
          )
        : transactionId
          ? eq(schema.ledgerTransactions.id, transactionId)
          : eq(schema.ledgerTransactions.reference, reference!);

    const [existing] = await executor
      .select()
      .from(schema.ledgerTransactions)
      .where(lookup)
      .limit(1)
      .for("update");
    if (!existing) {
      throw new LedgerError(
        "TRANSACTION_NOT_FOUND",
        "Ledger transaction not found.",
        404,
      );
    }

    const previousStatus = existing.status;
    if (previousStatus === to) {
      // Retried transition (webhook duplicate, job retry): no-op.
      return { transaction: existing, previousStatus, changed: false };
    }

    assertLedgerTransition(previousStatus, to);

    const now = new Date();
    const values: Partial<typeof schema.ledgerTransactions.$inferInsert> = {
      status: to,
      updatedAt: now,
    };
    if (reason !== undefined) values.statusReason = reason;
    if (to === "succeeded") {
      values.postedAt = existing.postedAt ?? now;
      values.completedAt = now;
    } else if (to === "failed") {
      values.completedAt = now;
    }

    const [updated] = await executor
      .update(schema.ledgerTransactions)
      .set(values)
      .where(eq(schema.ledgerTransactions.id, existing.id))
      .returning();
    if (!updated) {
      throw new LedgerError(
        "TRANSACTION_NOT_FOUND",
        "Ledger transaction disappeared during the status change.",
        404,
      );
    }

    return { transaction: updated, previousStatus, changed: true };
  }, options.tx);
}
