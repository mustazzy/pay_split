import "server-only";
import { eq } from "drizzle-orm";
import type { Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";

export type JobRow = typeof schema.jobs.$inferSelect;

export type JobQueueExecutor = Pick<Database, "select" | "insert">;

export interface EnqueueJobInput {
  type: string;
  dedupeKey: string;
  payload: Record<string, unknown>;
  maxAttempts?: number;
  runAfter?: Date;
}

export interface EnqueueJobResult {
  job: JobRow;
  created: boolean;
}

/**
 * Durable DB-backed job enqueue. The unique dedupe key makes retries safe:
 * enqueueing the same logical job again returns the existing row instead of
 * creating a duplicate.
 */
export async function enqueueJob(
  executor: JobQueueExecutor,
  input: EnqueueJobInput,
): Promise<EnqueueJobResult> {
  const [inserted] = await executor
    .insert(schema.jobs)
    .values({
      type: input.type,
      dedupeKey: input.dedupeKey,
      payload: input.payload,
      maxAttempts: input.maxAttempts ?? 5,
      runAfter: input.runAfter ?? new Date(),
    })
    .onConflictDoNothing({ target: schema.jobs.dedupeKey })
    .returning();

  if (inserted) {
    return { job: inserted, created: true };
  }

  const [existing] = await executor
    .select()
    .from(schema.jobs)
    .where(eq(schema.jobs.dedupeKey, input.dedupeKey))
    .limit(1);

  if (!existing) {
    throw new Error("Unable to enqueue job");
  }
  return { job: existing, created: false };
}
