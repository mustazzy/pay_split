import "server-only";
import { z } from "zod";
import {
  hePaidTransactionSchema,
  parseHePaidTransaction,
  type HePaidTransaction,
} from "./transactions";
import {
  parseHePaidTransfer,
  type HePaidTransfer,
  type HePaidTransferStatus,
} from "./transfers";

const eventIdSchema = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (value) => !/[\s\u0000-\u001f\u007f]/.test(value),
    "event id must not contain whitespace or control characters",
  );

const eventTypeSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z][a-z0-9_.-]*$/, "event type must be a dot-separated name");

export const hePaidWebhookEventSchema = z
  .object({
    id: eventIdSchema,
    type: eventTypeSchema,
    createdAt: z.string().min(1).max(100),
    mode: z.enum(["Test", "Live"]),
    data: z.record(z.string(), z.unknown()),
  })
  .passthrough();

export type HePaidWebhookEvent = z.infer<typeof hePaidWebhookEventSchema>;

export interface HePaidVirtualAccountCredit {
  transaction: HePaidTransaction;
  virtualAccount: {
    id: string;
    reference: string;
  };
}

const virtualAccountCreditSchema = z
  .object({
    transaction: hePaidTransactionSchema,
    virtualAccount: z
      .object({
        id: z.string().min(1),
        reference: z.string().min(1),
      })
      .passthrough(),
  })
  .passthrough();

/**
 * Parse the `virtual_account.credited` event data. Returns null for malformed
 * or incomplete payloads so the event can be acknowledged without side effects.
 */
export function parseHePaidVirtualAccountCredit(
  data: unknown,
): HePaidVirtualAccountCredit | null {
  const parsed = virtualAccountCreditSchema.safeParse(data);
  if (!parsed.success) return null;
  const transaction = parseHePaidTransaction(parsed.data.transaction);
  if (!transaction) return null;
  return {
    transaction,
    virtualAccount: {
      id: parsed.data.virtualAccount.id,
      reference: parsed.data.virtualAccount.reference,
    },
  };
}

export function parseHePaidTransferWebhookEvent(event: {
  type: string;
  data: unknown;
}): { transfer: HePaidTransfer; expectedStatus: HePaidTransferStatus } | null {
  const expectedStatus: HePaidTransferStatus | null =
    event.type === "transfer.succeeded"
      ? "Succeeded"
      : event.type === "transfer.failed"
        ? "Failed"
        : event.type === "transfer.reversed"
          ? "Reversed"
          : null;
  if (!expectedStatus) return null;
  const transfer = parseHePaidTransfer(event.data);
  if (!transfer || transfer.status !== expectedStatus) return null;
  return { transfer, expectedStatus };
}

export function parseHePaidWebhookEvent(
  payload: unknown,
): HePaidWebhookEvent | null {
  const result = hePaidWebhookEventSchema.safeParse(payload);
  return result.success ? result.data : null;
}

/**
 * Parse the raw request body as JSON and validate the shared HePaid webhook
 * envelope. Returns null for malformed JSON or unsupported event shapes.
 */
export function parseHePaidWebhookRawBody(
  rawBody: string,
): HePaidWebhookEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  return parseHePaidWebhookEvent(parsed);
}
