import "server-only";
import { asc, inArray } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import type { HePaidProvider } from "@/lib/hepaid/provider";
import {
  reconcilePendingSalaryPayments,
  type ReconcilePendingSalaryPaymentsResult,
} from "@/lib/salary-payments/service";
import { recomputeSplitExecutionStatus } from "@/lib/splits/status";
import {
  reconcilePendingTransfers,
  type ReconcileTransfersResult,
} from "@/lib/transfers/service";

export interface ReconcileSplitExecutionsResult {
  scanned: number;
  updated: number;
  finalized: number;
  errors: number;
}

export interface ReconcileRunOptions {
  provider?: HePaidProvider;
  db?: Database;
  limit?: number;
}

export interface ReconcileRunResult {
  transfers: ReconcileTransfersResult;
  salaryPayments: ReconcilePendingSalaryPaymentsResult;
  executions: ReconcileSplitExecutionsResult;
}

/**
 * Recompute stuck pending/processing split executions from their allocation
 * states. Executions still waiting on provider transfers stay pending until
 * the transfer reconciliation pass updates their allocation.
 */
export async function reconcileSplitExecutions(
  options: { db?: Database; limit?: number } = {},
): Promise<ReconcileSplitExecutionsResult> {
  const db = options.db ?? getDb();
  const limit = Math.min(200, Math.max(1, options.limit ?? 50));

  const rows = await db
    .select({
      id: schema.splitExecutions.id,
      status: schema.splitExecutions.status,
    })
    .from(schema.splitExecutions)
    .where(
      inArray(schema.splitExecutions.status, ["pending", "processing"]),
    )
    .orderBy(
      asc(schema.splitExecutions.createdAt),
      asc(schema.splitExecutions.id),
    )
    .limit(limit);

  const result: ReconcileSplitExecutionsResult = {
    scanned: rows.length,
    updated: 0,
    finalized: 0,
    errors: 0,
  };

  for (const row of rows) {
    try {
      const updated = await db.transaction((tx) =>
        recomputeSplitExecutionStatus(tx, row.id),
      );
      if (updated && updated.status !== row.status) {
        result.updated += 1;
        if (updated.status !== "pending") result.finalized += 1;
      }
    } catch {
      result.errors += 1;
    }
  }

  return result;
}

/**
 * Idempotent reconciliation pass run by the protected cron route. It asks the
 * provider about stuck transfers (GET transfer, retrying safe missing ones
 * with the same idempotency key), verifies pending salary credits, and
 * finalizes split executions whose allocations have resolved.
 */
export async function runReconciliation(
  options: ReconcileRunOptions = {},
): Promise<ReconcileRunResult> {
  const db = options.db ?? getDb();
  const limit = Math.min(200, Math.max(1, options.limit ?? 50));

  const transfers = await reconcilePendingTransfers({
    db,
    provider: options.provider,
    limit,
  });
  const salaryPayments = await reconcilePendingSalaryPayments({
    db,
    provider: options.provider,
    limit,
  });
  const executions = await reconcileSplitExecutions({ db, limit });

  return { transfers, salaryPayments, executions };
}

/**
 * Backwards-friendly alias for job runners that look for a single reconcile
 * entry point.
 */
export const reconcileStuckRecords = runReconciliation;
