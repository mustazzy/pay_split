import "server-only";
import { eq } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { fieldErrors } from "@/lib/auth/validation";
import { TransactionError } from "./errors";
import { listTransactionsForDateRange } from "./service";
import {
  TRANSACTION_STATUSES,
  TRANSACTION_TYPES,
  statementQuerySchema,
  type StatementQuery,
} from "./validation";
import type {
  StatementSummaryView,
  StatementView,
  TransactionStatusTotalView,
  TransactionTypeTotalView,
} from "./view-types";

function summarizeTransactions(
  transactions: StatementView["transactions"],
  from: string,
  to: string,
  generatedAt: string,
): StatementSummaryView {
  const byType: TransactionTypeTotalView[] = [];
  for (const type of TRANSACTION_TYPES) {
    const matching = transactions.filter((transaction) => transaction.type === type);
    if (matching.length === 0) continue;
    byType.push({
      type,
      count: matching.length,
      amountMinor: matching.reduce((sum, item) => sum + item.amountMinor, 0),
    });
  }

  const byStatus: TransactionStatusTotalView[] = [];
  for (const status of TRANSACTION_STATUSES) {
    const matching = transactions.filter(
      (transaction) => transaction.status === status,
    );
    if (matching.length === 0) continue;
    byStatus.push({
      status,
      count: matching.length,
      amountMinor: matching.reduce((sum, item) => sum + item.amountMinor, 0),
    });
  }

  const currency = transactions[0]?.currency ?? "NGN";
  const totalAmountMinor = transactions.reduce(
    (sum, transaction) => sum + transaction.amountMinor,
    0,
  );

  return {
    from,
    to,
    generatedAt,
    currency,
    transactionCount: transactions.length,
    totalAmountMinor,
    byType,
    byStatus,
  };
}

/**
 * Account statement data for a UTC date range. Every ledger transaction in
 * the period is included, including pending, failed and reversed records, so
 * summary totals reconcile with the listed rows.
 */
export async function getStatement(
  userId: string,
  input: Pick<StatementQuery, "from" | "to">,
  dbOverride?: Database,
): Promise<StatementView> {
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new TransactionError(
      400,
      "VALIDATION_ERROR",
      "A user id is required.",
    );
  }
  const parsed = statementQuerySchema.safeParse(input);
  if (!parsed.success) {
    throw new TransactionError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      fieldErrors(parsed.error),
    );
  }

  const db = dbOverride ?? getDb();
  const { from, to } = parsed.data;
  const [user] = await db
    .select({
      firstName: schema.users.firstName,
      lastName: schema.users.lastName,
      name: schema.users.name,
      email: schema.users.email,
    })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!user) {
    throw new TransactionError(404, "USER_NOT_FOUND", "User not found.");
  }

  const transactions = await listTransactionsForDateRange(userId, from, to, db);
  const generatedAt = new Date().toISOString();
  const summary = summarizeTransactions(transactions, from, to, generatedAt);
  const displayName =
    user.name?.trim() ||
    [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
    "PaySplit customer";

  return {
    from,
    to,
    generatedAt,
    account: {
      name: displayName,
      email: user.email,
    },
    summary,
    transactions,
  };
}
