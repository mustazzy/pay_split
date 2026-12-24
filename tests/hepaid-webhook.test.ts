import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { POST as hePaidWebhookPOST } from "@/app/api/webhooks/hepaid/route";
import * as schema from "@/lib/db/schema";
import { env } from "@/lib/env";
import { enqueueJob } from "@/lib/jobs/queue";
import { setBackgroundTaskScheduler } from "@/lib/jobs/scheduler";
import { processJob } from "@/lib/jobs/worker";
import { processHePaidWebhookJob } from "@/lib/hepaid/webhook-service";
import { createTestDb } from "./helpers/db";

const { db, client } = createTestDb();
const WEBHOOK_SECRET = env.HEPAID_WEBHOOK_SECRET;

function sign(rawBody: string, timestamp: number, secret = WEBHOOK_SECRET) {
  const signature = createHmac("sha256", secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

function pingEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: `evt-${crypto.randomUUID()}`,
    type: "ping",
    createdAt: "2026-12-21T10:00:00+00:00",
    mode: "Test" as const,
    data: {
      message: "Hello from HePaid",
      endpointId: "endpoint-1",
    },
    ...overrides,
  };
}

function webhookRequest(
  rawBody: string,
  headers: Record<string, string | undefined>,
) {
  const resolved = new Headers();
  for (const [key, value] of Object.entries(headers)) {
    if (value !== undefined) resolved.set(key, value);
  }
  return new Request("http://localhost:3000/api/webhooks/hepaid", {
    method: "POST",
    headers: resolved,
    body: rawBody,
  });
}

function signedHeaders(
  rawBody: string,
  event: Record<string, unknown>,
  options: {
    timestamp?: number;
    secret?: string;
    signature?: string | null;
    overrides?: Record<string, string | undefined>;
  } = {},
) {
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
  const headers: Record<string, string | undefined> = {
    "content-type": "application/json",
    "hepaid-signature":
      options.signature === null
        ? undefined
        : (options.signature ??
          sign(rawBody, timestamp, options.secret)),
    "hepaid-event-id": typeof event.id === "string" ? event.id : undefined,
    "hepaid-event-type":
      typeof event.type === "string" ? event.type : undefined,
    ...options.overrides,
  };
  return headers;
}

async function sendEvent(
  event: Record<string, unknown>,
  options: {
    rawBody?: string;
    timestamp?: number;
    secret?: string;
    signature?: string | null;
    overrides?: Record<string, string | undefined>;
  } = {},
) {
  const rawBody = options.rawBody ?? JSON.stringify(event);
  const response = await hePaidWebhookPOST(
    webhookRequest(rawBody, signedHeaders(rawBody, event, options)),
  );
  return { response, rawBody };
}

let scheduledTasks: Array<() => Promise<void>> = [];

beforeEach(async () => {
  scheduledTasks = [];
  setBackgroundTaskScheduler((task) => {
    scheduledTasks.push(task);
  });
  await db.delete(schema.jobs);
  await db.delete(schema.webhookEvents);
});

afterEach(() => {
  setBackgroundTaskScheduler(null);
});

afterAll(async () => {
  await db.delete(schema.jobs);
  await db.delete(schema.webhookEvents);
  await client.end({ timeout: 5 });
});

describe("HePaid webhook endpoint", () => {
  it("rejects missing, invalid, tampered, and stale signatures without storing anything", async () => {
    const event = pingEvent();
    const rawBody = JSON.stringify(event);

    const missing = await sendEvent(event, { signature: null });
    expect(missing.response.status).toBe(401);
    expect(await missing.response.json()).toEqual({
      error: {
        code: "INVALID_SIGNATURE",
        message: "Invalid webhook signature.",
      },
    });

    const wrongSecret = await sendEvent(event, {
      secret: "whsec_wrong-secret",
    });
    expect(wrongSecret.response.status).toBe(401);

    const timestamp = Math.floor(Date.now() / 1000);
    const tampered = await hePaidWebhookPOST(
      webhookRequest(JSON.stringify({ ...event, mode: "Live" }), {
        "content-type": "application/json",
        "hepaid-signature": sign(rawBody, timestamp),
        "hepaid-event-id": event.id,
        "hepaid-event-type": event.type,
      }),
    );
    expect(tampered.status).toBe(401);

    const stale = await sendEvent(event, { timestamp: timestamp - 301 });
    expect(stale.response.status).toBe(401);

    const malformed = await hePaidWebhookPOST(
      webhookRequest(rawBody, {
        "content-type": "application/json",
        "hepaid-signature": "t=not-a-timestamp,v1=abc",
        "hepaid-event-id": event.id,
        "hepaid-event-type": event.type,
      }),
    );
    expect(malformed.status).toBe(401);

    expect(scheduledTasks).toHaveLength(0);
    expect(await db.select().from(schema.webhookEvents)).toHaveLength(0);
    expect(await db.select().from(schema.jobs)).toHaveLength(0);
  });

  it("verifies the raw body, stores the event, enqueues a job and processes asynchronously", async () => {
    const event = pingEvent();
    // Non-canonical formatting proves the signature is checked over raw bytes
    // rather than a re-serialized JSON object.
    const rawBody = JSON.stringify(event, null, 2);

    const { response } = await sendEvent(event, { rawBody });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: { received: true },
    });

    // Response returns before the job runs.
    expect(scheduledTasks).toHaveLength(1);
    const [stored] = await db.select().from(schema.webhookEvents);
    expect(stored).toMatchObject({
      provider: "hepaid",
      eventId: event.id,
      eventType: "ping",
      status: "queued",
      attempts: 0,
      lastError: null,
    });
    expect(stored.payload).toMatchObject({
      id: event.id,
      type: "ping",
      mode: "Test",
    });
    expect(stored.headers).toMatchObject({
      "hepaid-event-id": event.id,
      "hepaid-event-type": "ping",
      "content-type": "application/json",
    });
    expect(stored.headers?.["hepaid-signature"]).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(WEBHOOK_SECRET);

    const [job] = await db.select().from(schema.jobs);
    expect(job).toMatchObject({
      type: "hepaid.webhook",
      dedupeKey: `wh:hepaid:${event.id}`,
      status: "pending",
      attempts: 0,
      payload: { webhookEventId: stored.id },
    });

    await scheduledTasks[0]();

    const [processedEvent] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.id, stored.id));
    expect(processedEvent).toMatchObject({
      status: "ignored",
      attempts: 1,
      lastError: null,
    });
    expect(processedEvent.processedAt).toBeTruthy();

    const [finishedJob] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.id, job.id));
    expect(finishedJob).toMatchObject({
      status: "succeeded",
      attempts: 1,
      lastError: null,
      lockedAt: null,
    });

    // Re-running the handler for an already-finished event is a no-op.
    await expect(
      processHePaidWebhookJob({ webhookEventId: stored.id }),
    ).resolves.toBe("ignored");
    const [stillProcessed] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.id, stored.id));
    expect(stillProcessed.attempts).toBe(1);
    expect(stillProcessed.status).toBe("ignored");
  });

  it("accepts documented virtual account credit events and deduplicates concurrent job claims", async () => {
    const event = {
      id: `evt-${crypto.randomUUID()}`,
      type: "virtual_account.credited",
      createdAt: "2026-11-01T15:31:36+00:00",
      mode: "Test",
      data: {
        transaction: {
          id: `txn-${crypto.randomUUID()}`,
          reference: "va-MNFY-97-20261101163134-000033",
          status: "Succeeded",
          amount: 2_300_000,
          currency: "NGN",
          amountPaid: 2_300_000,
          fee: 46_000,
          feePaidBy: null,
          sender: {
            accountName: "BOLA ADE",
            accountNumber: "0123456789",
            bankCode: "057",
          },
        },
        virtualAccount: {
          id: `va-${crypto.randomUUID()}`,
          reference: "salary_user_1",
          status: "Active",
          currency: "NGN",
          accounts: [
            {
              bankCode: "035",
              bankName: "Wema bank",
              accountNumber: "0012345678",
              accountName: "Ada Obi",
            },
          ],
        },
      },
    };

    const { response } = await sendEvent(event);
    expect(response.status).toBe(200);
    expect(scheduledTasks).toHaveLength(1);

    const [stored] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.eventId, event.id));
    expect(stored).toMatchObject({
      provider: "hepaid",
      eventType: "virtual_account.credited",
      status: "queued",
    });
    expect(stored.payload).toEqual(event);

    const [job] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.dedupeKey, `wh:hepaid:${event.id}`));

    // Two workers racing for the same job: only one may claim and run it.
    const results = await Promise.all([
      processJob(job.id),
      processJob(job.id),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(results.filter((result) => result?.status === "succeeded")).toHaveLength(
      1,
    );

    const [processedEvent] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.id, stored.id));
    expect(processedEvent).toMatchObject({
      status: "ignored",
      attempts: 1,
    });
  });

  it("treats duplicate deliveries as 200 no-ops", async () => {
    const event = pingEvent();

    const first = await sendEvent(event);
    expect(first.response.status).toBe(200);
    expect(await first.response.json()).toEqual({
      data: { received: true },
    });
    expect(scheduledTasks).toHaveLength(1);

    // A provider retry has the same event id but a fresh timestamp/signature.
    const retryTimestamp = Math.floor(Date.now() / 1000) + 1;
    const duplicate = await sendEvent(event, {
      timestamp: retryTimestamp,
      rawBody: JSON.stringify(event),
    });
    expect(duplicate.response.status).toBe(200);
    expect(await duplicate.response.json()).toEqual({
      data: { received: true, duplicate: true },
    });

    expect(await db.select().from(schema.webhookEvents)).toHaveLength(1);
    expect(await db.select().from(schema.jobs)).toHaveLength(1);
    expect(scheduledTasks).toHaveLength(1);

    await scheduledTasks[0]();

    const duplicateAfterProcessing = await sendEvent(event, {
      timestamp: retryTimestamp + 1,
    });
    expect(duplicateAfterProcessing.response.status).toBe(200);
    expect(await duplicateAfterProcessing.response.json()).toEqual({
      data: { received: true, duplicate: true },
    });
    expect(await db.select().from(schema.webhookEvents)).toHaveLength(1);
    expect(await db.select().from(schema.jobs)).toHaveLength(1);
    expect(scheduledTasks).toHaveLength(1);
  });

  it("rejects invalid payloads, header mismatches and oversized bodies", async () => {
    const malformedBody = "{not-json";
    const malformed = await hePaidWebhookPOST(
      webhookRequest(malformedBody, {
        "content-type": "application/json",
        "hepaid-signature": sign(malformedBody, Math.floor(Date.now() / 1000)),
      }),
    );
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe("INVALID_PAYLOAD");

    const incomplete = { id: "evt-incomplete", type: "ping" };
    const incompleteRes = await sendEvent(incomplete);
    expect(incompleteRes.response.status).toBe(400);

    const event = pingEvent();
    const wrongHeaderId = await sendEvent(event, {
      overrides: { "hepaid-event-id": "evt-someone-else" },
    });
    expect(wrongHeaderId.response.status).toBe(400);

    const wrongHeaderType = await sendEvent(event, {
      overrides: { "hepaid-event-type": "payment.succeeded" },
    });
    expect(wrongHeaderType.response.status).toBe(400);

    const eventWithNestedData = pingEvent({
      data: { message: "x".repeat(256_000) },
    });
    const tooLarge = await sendEvent(eventWithNestedData);
    expect(tooLarge.response.status).toBe(413);
    expect((await tooLarge.response.json()).error.code).toBe(
      "PAYLOAD_TOO_LARGE",
    );

    expect(scheduledTasks).toHaveLength(0);
    expect(await db.select().from(schema.webhookEvents)).toHaveLength(0);
    expect(await db.select().from(schema.jobs)).toHaveLength(0);
  });

  it("retries failed jobs with backoff and marks them dead after the last attempt", async () => {
    const { job } = await enqueueJob(db, {
      type: "hepaid.webhook",
      dedupeKey: `wh:hepaid:failed-${crypto.randomUUID()}`,
      payload: {},
      maxAttempts: 2,
    });

    const first = await processJob(job.id);
    expect(first).toEqual({ jobId: job.id, status: "pending" });

    const [retry] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.id, job.id));
    expect(retry).toMatchObject({
      status: "pending",
      attempts: 1,
      lastError: "invalid_job_payload",
      lockedAt: null,
    });
    expect(retry.runAfter.getTime()).toBeGreaterThan(Date.now());

    // A worker cannot claim a job scheduled for the future.
    expect(await processJob(job.id)).toBeNull();

    await db
      .update(schema.jobs)
      .set({ runAfter: new Date(Date.now() - 1000) })
      .where(eq(schema.jobs.id, job.id));

    const second = await processJob(job.id);
    expect(second).toEqual({ jobId: job.id, status: "dead" });

    const [dead] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.id, job.id));
    expect(dead).toMatchObject({
      status: "dead",
      attempts: 2,
      lastError: "invalid_job_payload",
      lockedAt: null,
    });
    expect(await processJob(job.id)).toBeNull();
  });
});
