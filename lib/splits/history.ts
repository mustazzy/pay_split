import "server-only";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { toTransferView } from "@/lib/transfers/service";
import { SplitExecutionError } from "./errors";
import { getSplitExecutionView } from "./service";
import type { SplitExecutionListQuery } from "./validation";
import type {
  SplitAllocationDetailView,
  SplitExecutionDetailView,
  SplitExecutionListView,
  SplitExecutionSummaryView,
  SplitLinkedTransactionView,
  SplitReceiptView,
} from "./view-types";

export type {
  SplitAllocationDetailView,
  SplitAllocationView,
  SplitExecutionDetailView,
  SplitExecutionListView,
  SplitExecutionPaginationView,
  SplitExecutionSummaryView,
  SplitExecutionView,
  SplitLinkedTransactionView,
  SplitReceiptDestinationView,
  SplitReceiptView,
} from "./view-types";

type SplitExecutionRow = typeof schema.splitExecutions.$inferSelect;
type LedgerTransactionRow = typeof schema.ledgerTransactions.$inferSelect;

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 100;
const RECEIPT_TRANSACTION_TYPES = new Set([
  "wallet_allocation",
  "beneficiary_transfer",
]);

function assertUserId(userId: string): void {
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new SplitExecutionError(
      400,
      "VALIDATION_ERROR",
      "A user id is required.",
    );
  }
}

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_LIST_LIMIT;
  if (!Number.isFinite(limit)) return DEFAULT_LIST_LIMIT;
  const floored = Math.floor(limit);
  if (floored < 1) return 1;
  if (floored > MAX_LIST_LIMIT) return MAX_LIST_LIMIT;
  return floored;
}

function normalizeOffset(offset: number | undefined): number {
  if (offset === undefined || !Number.isFinite(offset)) return 0;
  return Math.max(0, Math.floor(offset));
}

function toExecutionSummaryView(
  execution: SplitExecutionRow,
): SplitExecutionSummaryView {
  return {
    id: execution.id,
    userId: execution.userId,
    salaryPaymentId: execution.salaryPaymentId,
    adminRunId: execution.adminRunId,
    trigger: execution.trigger,
    reference: execution.reference,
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
  };
}

function toLinkedTransactionView(
  transaction: LedgerTransactionRow,
): SplitLinkedTransactionView {
  return {
    id: transaction.id,
    reference: transaction.reference,
    type: transaction.type,
    status: transaction.status,
    statusReason: transaction.statusReason,
    amountMinor: transaction.amountMinor,
    currency: transaction.currency,
    description: transaction.description,
    allocationId: transaction.splitAllocationId,
    transferId: transaction.transferId,
    reversesTransactionId: transaction.reversesTransactionId,
    createdAt: transaction.createdAt.toISOString(),
    postedAt: transaction.postedAt?.toISOString() ?? null,
    completedAt: transaction.completedAt?.toISOString() ?? null,
    reversedAt: transaction.reversedAt?.toISOString() ?? null,
  };
}

/**
 * List split executions newest first with their persisted totals and overall
 * status. Supports status/trigger filters and simple limit/offset paging.
 */
export async function listSplitExecutions(
  userId: string,
  options: SplitExecutionListQuery = {},
  dbOverride?: Database,
): Promise<SplitExecutionListView> {
  assertUserId(userId);
  const db = dbOverride ?? getDb();
  const limit = normalizeLimit(options.limit);
  const offset = normalizeOffset(options.offset);
  const status = options.status ?? "all";
  const trigger = options.trigger ?? "all";

  const filters = [eq(schema.splitExecutions.userId, userId)];
  if (status !== "all") {
    filters.push(eq(schema.splitExecutions.status, status));
  }
  if (trigger !== "all") {
    filters.push(eq(schema.splitExecutions.trigger, trigger));
  }
  const where = and(...filters);

  const [countRow] = await db
    .select({ total: sql<string>`count(*)::text` })
    .from(schema.splitExecutions)
    .where(where);
  const total = Number(countRow?.total ?? "0");

  const rows = await db
    .select()
    .from(schema.splitExecutions)
    .where(where)
    .orderBy(
      desc(schema.splitExecutions.createdAt),
      desc(schema.splitExecutions.id),
    )
    .limit(limit)
    .offset(offset);

  return {
    executions: rows.map(toExecutionSummaryView),
    pagination: {
      limit,
      offset,
      total,
      hasMore: offset + rows.length < total,
    },
  };
}

/**
 * Complete split execution history detail. Allocation snapshots, linked
 * ledger transactions, transfers and receipts come from immutable records, so
 * the detail remains available after rules or destinations are edited/deleted.
 */
export async function getSplitExecutionDetail(
  userId: string,
  executionId: string,
  dbOverride?: Database,
): Promise<SplitExecutionDetailView> {
  assertUserId(userId);
  const db = dbOverride ?? getDb();
  const base = await getSplitExecutionView(executionId, {
    db,
    userId,
  });

  const allocationIds = base.allocations.map((allocation) => allocation.id);
  const linkedTransactionIds = base.allocations
    .map((allocation) => allocation.ledgerTransactionId)
    .filter((id): id is string => Boolean(id));

  const transactionScope =
    linkedTransactionIds.length > 0
      ? or(
          eq(schema.ledgerTransactions.splitExecutionId, base.id),
          inArray(schema.ledgerTransactions.id, linkedTransactionIds),
        )
      : eq(schema.ledgerTransactions.splitExecutionId, base.id);

  const [transactionRows, transferRows] = await Promise.all([
    db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        and(
          eq(schema.ledgerTransactions.userId, userId),
          transactionScope,
        ),
      )
      .orderBy(
        asc(schema.ledgerTransactions.createdAt),
        asc(schema.ledgerTransactions.id),
      ),
    allocationIds.length > 0
      ? db
          .select()
          .from(schema.transfers)
          .where(
            and(
              eq(schema.transfers.userId, userId),
              inArray(schema.transfers.allocationId, allocationIds),
            ),
          )
          .orderBy(asc(schema.transfers.createdAt), asc(schema.transfers.id))
      : Promise.resolve([]),
  ]);

  const transactions = transactionRows.map(toLinkedTransactionView);
  const transactionById = new Map(
    transactions.map((transaction) => [transaction.id, transaction]),
  );
  const transferByAllocationId = new Map(
    transferRows.map((transfer) => [
      transfer.allocationId,
      toTransferView(transfer),
    ]),
  );
  const allocationById = new Map(
    base.allocations.map((allocation) => [allocation.id, allocation]),
  );

  const allocations: SplitAllocationDetailView[] = base.allocations.map(
    (allocation) => ({
      ...allocation,
      transaction: allocation.ledgerTransactionId
        ? (transactionById.get(allocation.ledgerTransactionId) ?? null)
        : null,
      transfer: transferByAllocationId.get(allocation.id) ?? null,
    }),
  );

  const receipts: SplitReceiptView[] = transactions
    .filter(
      (transaction) =>
        transaction.status === "succeeded" &&
        RECEIPT_TRANSACTION_TYPES.has(transaction.type),
    )
    .map((transaction) => {
      const allocation = transaction.allocationId
        ? allocationById.get(transaction.allocationId)
        : undefined;
      return {
        id: `receipt:${transaction.id}`,
        transactionId: transaction.id,
        allocationId: transaction.allocationId,
        reference: transaction.reference,
        type: transaction.type,
        status: transaction.status,
        amountMinor: transaction.amountMinor,
        currency: transaction.currency,
        issuedAt:
          transaction.postedAt ??
          transaction.completedAt ??
          transaction.createdAt,
        source: "salary_account",
        destination: allocation
          ? {
              type: allocation.destinationType,
              id: allocation.destinationId,
              name: allocation.destinationName,
            }
          : null,
        description: transaction.description,
      };
    });

  return {
    ...base,
    allocations,
    transactions,
    receipts,
  };
}
