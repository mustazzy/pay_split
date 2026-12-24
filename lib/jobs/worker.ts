import "server-only";
import { and, eq, lte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { processHePaidWebhookJob } from "@/lib/hepaid/webhook-service";
import type { JobRow } from "./queue";

export interface ProcessJobResult {
  jobId: string;
  status: "succeeded" | "pending" | "dead";
}

export class JobProcessingError extends Error {
  constructor(public readonly code: string) {
    super("Job processing failed.");
    this.name = "JobProcessingError";
  }
}

/** Exponential backoff between automatic job retries (5s, 10s, 20s...). */
export function jobRetryDelayMs(attempts: number): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(5_000 * 2 ** exponent, 5 * 60_000);
}

function safeErrorCode(error: unknown): string {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string" &&
    /^[a-z][a-z0-9_]{0,63}$/.test((error as { code: string }).code)
  ) {
    return (error as { code: string }).code;
  }
  return "processing_error";
}

async function runJobHandler(job: JobRow): Promise<void> {
  switch (job.type) {
    case "hepaid.webhook":
      await processHePaidWebhookJob(job.payload ?? {});
      return;
    default:
      throw new JobProcessingError("unknown_job_type");
  }
}

/**
 * Claim and run one durable job. Claiming is an atomic update so concurrent
 * runners cannot execute the same job twice. Failures record a safe error code
 * and either reschedule the job with backoff or mark it dead after the final
 * attempt. Processing failures are returned rather than thrown so `after()`
 * callbacks stay quiet.
 */
export async function processJob(
  jobId: string,
): Promise<ProcessJobResult | null> {
  const db = getDb();
  const now = new Date();
  const [claimed] = await db
    .update(schema.jobs)
    .set({
      status: "processing",
      attempts: sql`${schema.jobs.attempts} + 1`,
      lockedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.jobs.id, jobId),
        eq(schema.jobs.status, "pending"),
        lte(schema.jobs.runAfter, now),
      ),
    )
    .returning();

  if (!claimed) return null;

  try {
    await runJobHandler(claimed);
    const finishedAt = new Date();
    await db
      .update(schema.jobs)
      .set({
        status: "succeeded",
        lockedAt: null,
        lastError: null,
        updatedAt: finishedAt,
      })
      .where(
        and(
          eq(schema.jobs.id, claimed.id),
          eq(schema.jobs.status, "processing"),
        ),
      );
    return { jobId: claimed.id, status: "succeeded" };
  } catch (error) {
    const dead = claimed.attempts >= claimed.maxAttempts;
    const runAfter = new Date(Date.now() + jobRetryDelayMs(claimed.attempts));
    await db
      .update(schema.jobs)
      .set({
        status: dead ? "dead" : "pending",
        runAfter: dead ? claimed.runAfter : runAfter,
        lockedAt: null,
        lastError: safeErrorCode(error),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.jobs.id, claimed.id),
          eq(schema.jobs.status, "processing"),
        ),
      );
    return { jobId: claimed.id, status: dead ? "dead" : "pending" };
  }
}
