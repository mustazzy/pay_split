import "server-only";
import { eq } from "drizzle-orm";
import type { Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";

export type SplitExecutionRecord = typeof schema.splitExecutions.$inferSelect;
export type SplitAllocationStatus =
  (typeof schema.allocationStatusEnum.enumValues)[number];
export type SplitExecutionStatus =
  (typeof schema.executionStatusEnum.enumValues)[number];

type SplitStatusTx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Derive the execution status from its allocations, following the split
 * lifecycle rules in PLAN.md:
 * - any pending/processing allocation keeps the execution pending;
 * - otherwise a mix of succeeded and skipped/failed is partially_completed;
 * - all succeeded is successful;
 * - anything else is failed.
 */
export function computeSplitExecutionStatus(
  allocationStatuses: SplitAllocationStatus[],
): SplitExecutionStatus {
  if (allocationStatuses.length === 0) return "pending";
  const hasPending = allocationStatuses.some(
    (status) => status === "pending" || status === "processing",
  );
  if (hasPending) return "pending";
  const succeeded = allocationStatuses.filter(
    (status) => status === "succeeded",
  ).length;
  const notSucceeded = allocationStatuses.some(
    (status) => status !== "succeeded",
  );
  if (succeeded > 0 && notSucceeded) return "partially_completed";
  if (succeeded === allocationStatuses.length) return "successful";
  return "failed";
}

export interface SplitExecutionTotals {
  allocatedWalletMinor: number;
  allocatedBeneficiaryMinor: number;
  skippedMinor: number;
  pendingMinor: number;
  remainderMinor: number;
}

/**
 * Derive persisted execution totals from its allocations:
 * - wallet/beneficiary totals count funds allocated to each destination,
 *   including pending/processing beneficiary transfers that are still held;
 * - pending totals record the subset still awaiting provider confirmation;
 * - skipped totals record requested amounts of skipped rules, which never
 *   consume the pool;
 * - remainder is the part of the execution's source pool left unallocated in
 *   the salary account (including amounts returned by failed transfers).
 */
export function computeSplitExecutionTotals(
  sourceAmountMinor: number,
  allocations: ReadonlyArray<{
    status: SplitAllocationStatus;
    destinationType: "wallet" | "beneficiary";
    allocatedMinor: number;
    requestedMinor: number;
  }>,
): SplitExecutionTotals {
  let allocatedWalletMinor = 0;
  let allocatedBeneficiaryMinor = 0;
  let skippedMinor = 0;
  let pendingMinor = 0;

  for (const allocation of allocations) {
    if (allocation.status === "skipped") {
      skippedMinor += allocation.requestedMinor;
      continue;
    }
    if (
      allocation.status === "failed" ||
      allocation.status === "reversed"
    ) {
      continue;
    }
    if (allocation.destinationType === "wallet") {
      allocatedWalletMinor += allocation.allocatedMinor;
    } else {
      allocatedBeneficiaryMinor += allocation.allocatedMinor;
    }
    if (allocation.status === "pending" || allocation.status === "processing") {
      pendingMinor += allocation.allocatedMinor;
    }
  }

  const remainderMinor = Math.max(
    0,
    sourceAmountMinor - allocatedWalletMinor - allocatedBeneficiaryMinor,
  );

  return {
    allocatedWalletMinor,
    allocatedBeneficiaryMinor,
    skippedMinor,
    pendingMinor,
    remainderMinor,
  };
}

/**
 * Recompute and persist one execution's status and totals from its
 * allocations. Locks the execution row so transfer webhooks, reconciliation
 * and the split engine cannot race to overwrite a newer final status.
 * Executions without allocations (e.g. a freshly created automatic execution
 * waiting for the split engine) are left untouched.
 */
export async function recomputeSplitExecutionStatus(
  tx: SplitStatusTx,
  executionId: string,
  options: { now?: Date } = {},
): Promise<SplitExecutionRecord | null> {
  const [execution] = await tx
    .select()
    .from(schema.splitExecutions)
    .where(eq(schema.splitExecutions.id, executionId))
    .limit(1)
    .for("update");
  if (!execution) return null;

  const allocations = await tx
    .select({
      status: schema.splitAllocations.status,
      destinationType: schema.splitAllocations.destinationType,
      allocatedMinor: schema.splitAllocations.allocatedMinor,
      requestedMinor: schema.splitAllocations.requestedMinor,
    })
    .from(schema.splitAllocations)
    .where(eq(schema.splitAllocations.executionId, executionId));
  if (allocations.length === 0) return execution;

  const status = computeSplitExecutionStatus(
    allocations.map((allocation) => allocation.status),
  );
  const totals = computeSplitExecutionTotals(
    execution.sourceAmountMinor,
    allocations,
  );
  const now = options.now ?? new Date();
  const completedAt =
    status === "pending" ? null : (execution.completedAt ?? now);
  let failureReason = execution.failureReason;
  if (status === "pending" || status === "successful") {
    failureReason = null;
  } else if (status === "failed") {
    failureReason = failureReason ?? "allocations_failed";
  } else {
    failureReason = failureReason ?? "allocations_incomplete";
  }

  if (
    status === execution.status &&
    completedAt === execution.completedAt &&
    failureReason === execution.failureReason &&
    totals.allocatedWalletMinor === execution.allocatedWalletMinor &&
    totals.allocatedBeneficiaryMinor === execution.allocatedBeneficiaryMinor &&
    totals.skippedMinor === execution.skippedMinor &&
    totals.pendingMinor === execution.pendingMinor &&
    totals.remainderMinor === execution.remainderMinor
  ) {
    return execution;
  }

  const [updated] = await tx
    .update(schema.splitExecutions)
    .set({
      status,
      failureReason,
      completedAt,
      ...totals,
      updatedAt: now,
    })
    .where(eq(schema.splitExecutions.id, executionId))
    .returning();
  return updated ?? execution;
}
