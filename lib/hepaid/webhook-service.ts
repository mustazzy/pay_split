import "server-only";
import { NextResponse } from "next/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { apiError } from "@/lib/api/http";
import { getDb, type Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { enqueueJob } from "@/lib/jobs/queue";
import { env } from "@/lib/env";
import { processSalaryCreditWebhookEvent } from "@/lib/salary-payments/service";
import { processTransferWebhookEvent } from "@/lib/transfers/service";
import {
  parseHePaidWebhookEvent,
  parseHePaidWebhookRawBody,
  type HePaidWebhookEvent,
} from "./webhook-events";
import { verifyHePaidWebhookSignature } from "./webhook-signature";

const MAX_WEBHOOK_BODY_BYTES = 256_000;
const PROVIDER = "hepaid";

export class HePaidWebhookError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "HePaidWebhookError";
  }
}

export function hePaidWebhookErrorResponse(
  error: unknown,
): NextResponse | null {
  if (!(error instanceof HePaidWebhookError)) return null;
  return apiError(error.status, error.code, error.message);
}

export class HePaidWebhookProcessingError extends Error {
  constructor(public readonly code: string) {
    super("HePaid webhook processing failed.");
    this.name = "HePaidWebhookProcessingError";
  }
}

export interface ReceiveHePaidWebhookResult {
  received: true;
  duplicate?: boolean;
  /** Internal only: id of the durable job queued for processing. */
  jobId?: string;
  eventRowId?: string;
}

function storedHeaders(headers: Headers, event: HePaidWebhookEvent) {
  const result: Record<string, string> = {
    "hepaid-event-id": event.id,
    "hepaid-event-type": event.type,
  };
  for (const name of [
    "hepaid-signature",
    "content-type",
    "user-agent",
  ] as const) {
    const value = headers.get(name);
    if (value) result[name] = value;
  }
  return result;
}

/**
 * Verify and durably record a HePaid webhook delivery.
 *
 * The raw bytes are signature-checked before JSON parsing. A new event is
 * stored once (unique provider + event id) and a durable processing job is
 * enqueued in the same transaction. Repeat deliveries are successful no-ops.
 * Slow business processing is intentionally left to the job worker.
 */
export async function receiveHePaidWebhook(
  rawBody: Uint8Array,
  headers: Headers,
): Promise<ReceiveHePaidWebhookResult> {
  if (rawBody.byteLength > MAX_WEBHOOK_BODY_BYTES) {
    throw new HePaidWebhookError(
      413,
      "PAYLOAD_TOO_LARGE",
      "Webhook payload is too large.",
    );
  }

  const signatureHeader = headers.get("hepaid-signature");
  if (
    !verifyHePaidWebhookSignature(
      rawBody,
      signatureHeader,
      env.HEPAID_WEBHOOK_SECRET,
    )
  ) {
    throw new HePaidWebhookError(
      401,
      "INVALID_SIGNATURE",
      "Invalid webhook signature.",
    );
  }

  const event = parseHePaidWebhookRawBody(Buffer.from(rawBody).toString("utf8"));
  if (!event) {
    throw new HePaidWebhookError(
      400,
      "INVALID_PAYLOAD",
      "Unsupported webhook payload.",
    );
  }

  const headerEventId = headers.get("hepaid-event-id")?.trim();
  const headerEventType = headers.get("hepaid-event-type")?.trim();
  if (
    (headerEventId && headerEventId !== event.id) ||
    (headerEventType && headerEventType !== event.type)
  ) {
    throw new HePaidWebhookError(
      400,
      "INVALID_PAYLOAD",
      "Unsupported webhook payload.",
    );
  }

  const db = getDb();
  const receipt = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(schema.webhookEvents)
      .values({
        provider: PROVIDER,
        eventId: event.id,
        eventType: event.type,
        payload: event as unknown as Record<string, unknown>,
        headers: storedHeaders(headers, event),
        status: "queued",
        attempts: 0,
      })
      .onConflictDoNothing({
        target: [schema.webhookEvents.provider, schema.webhookEvents.eventId],
      })
      .returning();

    if (!inserted) {
      return { duplicate: true as const };
    }

    const { job } = await enqueueJob(tx, {
      type: "hepaid.webhook",
      dedupeKey: `wh:${PROVIDER}:${event.id}`,
      payload: { webhookEventId: inserted.id },
    });

    return {
      duplicate: false as const,
      jobId: job.id,
      eventRowId: inserted.id,
    };
  });

  if (receipt.duplicate) {
    return { received: true, duplicate: true };
  }
  return {
    received: true,
    jobId: receipt.jobId,
    eventRowId: receipt.eventRowId,
  };
}

async function dispatchHePaidEvent(
  event: HePaidWebhookEvent,
): Promise<"processed" | "ignored"> {
  switch (event.type) {
    case "virtual_account.credited":
      return processSalaryCreditWebhookEvent(event);
    case "transfer.succeeded":
    case "transfer.failed":
    case "transfer.reversed":
      return processTransferWebhookEvent(event);
    default:
      // Acknowledge unused event types without side effects.
      return "ignored";
  }
}

/**
 * Process a stored HePaid webhook event. Safe to retry: the event row is
 * claimed via its attempts counter and handlers must be idempotent.
 */
export async function processHePaidWebhookJob(
  payload: Record<string, unknown>,
  db: Database = getDb(),
): Promise<"processed" | "ignored"> {
  const webhookEventId = payload.webhookEventId;
  if (typeof webhookEventId !== "string" || webhookEventId.length === 0) {
    throw new HePaidWebhookProcessingError("invalid_job_payload");
  }

  const [row] = await db
    .select()
    .from(schema.webhookEvents)
    .where(eq(schema.webhookEvents.id, webhookEventId))
    .limit(1);

  if (!row || row.provider !== PROVIDER) {
    throw new HePaidWebhookProcessingError("event_not_found");
  }

  if (row.status === "processed" || row.status === "ignored") {
    // A retried job must never re-run side effects for a finished event.
    return row.status;
  }

  const event = parseHePaidWebhookEvent(row.payload);
  if (!event) {
    throw new HePaidWebhookProcessingError("invalid_event_payload");
  }

  const [claimed] = await db
    .update(schema.webhookEvents)
    .set({
      status: "processing",
      attempts: sql`${schema.webhookEvents.attempts} + 1`,
      lastError: null,
    })
    .where(
      and(
        eq(schema.webhookEvents.id, row.id),
        inArray(schema.webhookEvents.status, [
          "received",
          "queued",
          "failed",
        ]),
      ),
    )
    .returning();

  if (!claimed) {
    throw new HePaidWebhookProcessingError("event_already_processing");
  }

  try {
    const outcome = await dispatchHePaidEvent(event);
    await db
      .update(schema.webhookEvents)
      .set({
        status: outcome,
        processedAt: new Date(),
        lastError: null,
      })
      .where(
        and(
          eq(schema.webhookEvents.id, claimed.id),
          eq(schema.webhookEvents.status, "processing"),
        ),
      );
    return outcome;
  } catch (error) {
    await db
      .update(schema.webhookEvents)
      .set({ status: "failed", lastError: "processing_error" })
      .where(
        and(
          eq(schema.webhookEvents.id, claimed.id),
          eq(schema.webhookEvents.status, "processing"),
        ),
      );
    throw error;
  }
}
