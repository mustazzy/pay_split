import "server-only";
import { and, asc, eq, lte } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { processJob, type ProcessJobResult } from "./worker";

export interface ProcessDueJobsOptions {
  limit?: number;
}

export interface ProcessDueJobsResult {
  due: number;
  processed: number;
  succeeded: number;
  pending: number;
  dead: number;
  results: ProcessJobResult[];
}

/**
 * Claim and process due pending jobs from the durable queue. Safe to run from
 * cron: each job is claimed atomically inside `processJob`, so concurrent
 * runners cannot execute the same job twice.
 */
export async function processDueJobs(
  options: ProcessDueJobsOptions = {},
): Promise<ProcessDueJobsResult> {
  const db = getDb();
  const limit = Math.min(100, Math.max(1, options.limit ?? 50));
  const now = new Date();

  const due = await db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(
      and(
        eq(schema.jobs.status, "pending"),
        lte(schema.jobs.runAfter, now),
      ),
    )
    .orderBy(asc(schema.jobs.runAfter), asc(schema.jobs.createdAt))
    .limit(limit);

  const result: ProcessDueJobsResult = {
    due: due.length,
    processed: 0,
    succeeded: 0,
    pending: 0,
    dead: 0,
    results: [],
  };

  for (const row of due) {
    const processed = await processJob(row.id);
    if (!processed) continue;
    result.processed += 1;
    result.results.push(processed);
    if (processed.status === "succeeded") result.succeeded += 1;
    else if (processed.status === "pending") result.pending += 1;
    else result.dead += 1;
  }

  return result;
}
