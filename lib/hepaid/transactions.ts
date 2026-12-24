import "server-only";
import { z } from "zod";
import type { HePaidClient } from "./client";
import { HePaidError } from "./errors";

export type HePaidTransactionStatus =
  | "Pending"
  | "Succeeded"
  | "Failed"
  | "Abandoned"
  | "PartiallyRefunded"
  | "Refunded";

export type HePaidFeeBearer = "Organization" | "Customer";

export interface HePaidTransactionSender {
  accountName: string | null;
  accountNumber: string | null;
  bankCode: string | null;
  sessionId: string | null;
}

export interface HePaidTransaction {
  id: string;
  reference: string;
  mode: "Test" | "Live" | null;
  status: HePaidTransactionStatus;
  amount: number;
  currency: string;
  amountPaid: number;
  amountRefunded: number;
  fee: number;
  feeBearer: HePaidFeeBearer | null;
  amountDue: number | null;
  paidAt: string | null;
  failureReason: string | null;
  source: "Checkout" | "VirtualAccount" | "PaymentRequest" | null;
  virtualAccountId: string | null;
  walletId: string | null;
  sender: HePaidTransactionSender | null;
  createdAt: string | null;
}

export interface HePaidTransactionPage {
  items: HePaidTransaction[];
  page: number;
  pageSize: number;
  totalCount: number;
}

export interface HePaidListTransactionsOptions {
  page?: number;
  pageSize?: number;
}

const nullableString = z.string().nullable().optional();

const transactionSenderSchema = z
  .object({
    accountName: nullableString,
    accountNumber: nullableString,
    bankCode: nullableString,
    sessionId: nullableString,
  })
  .passthrough();

export const hePaidTransactionSchema = z
  .object({
    id: z.string().min(1),
    reference: z.string().min(1),
    mode: z.enum(["Test", "Live"]).nullable().optional(),
    status: z.enum([
      "Pending",
      "Succeeded",
      "Failed",
      "Abandoned",
      "PartiallyRefunded",
      "Refunded",
    ]),
    amount: z.number().int().nonnegative(),
    currency: z.string().min(3).max(3),
    amountPaid: z.number().int().nonnegative().nullable().optional(),
    amountRefunded: z.number().int().nonnegative().nullable().optional(),
    fee: z.number().int().nonnegative().nullable().optional(),
    feeBearer: z.enum(["Organization", "Customer"]).nullable().optional(),
    amountDue: z.number().int().nonnegative().nullable().optional(),
    paidAt: nullableString,
    failureReason: nullableString,
    source: z
      .enum(["Checkout", "VirtualAccount", "PaymentRequest"])
      .nullable()
      .optional(),
    virtualAccountId: nullableString,
    walletId: nullableString,
    sender: transactionSenderSchema.nullable().optional(),
    createdAt: nullableString,
  })
  .passthrough();

const pagedTransactionsSchema = z
  .object({
    items: z.array(z.unknown()),
    page: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    totalCount: z.number().int().nonnegative().optional(),
  })
  .passthrough();

function invalidResponse(): HePaidError {
  return new HePaidError(
    "invalid_response",
    "HePaid returned an invalid response.",
  );
}

export function parseHePaidTransaction(data: unknown): HePaidTransaction | null {
  const parsed = hePaidTransactionSchema.safeParse(data);
  if (!parsed.success) return null;
  const value = parsed.data;
  return {
    id: value.id,
    reference: value.reference,
    mode: value.mode ?? null,
    status: value.status,
    amount: value.amount,
    currency: value.currency,
    amountPaid: value.amountPaid ?? 0,
    amountRefunded: value.amountRefunded ?? 0,
    fee: value.fee ?? 0,
    feeBearer: value.feeBearer ?? null,
    amountDue: value.amountDue ?? null,
    paidAt: value.paidAt ?? null,
    failureReason: value.failureReason ?? null,
    source: value.source ?? null,
    virtualAccountId: value.virtualAccountId ?? null,
    walletId: value.walletId ?? null,
    sender: value.sender
      ? {
          accountName: value.sender.accountName ?? null,
          accountNumber: value.sender.accountNumber ?? null,
          bankCode: value.sender.bankCode ?? null,
          sessionId: value.sender.sessionId ?? null,
        }
      : null,
    createdAt: value.createdAt ?? null,
  };
}

function parseTransactionOrThrow(data: unknown): HePaidTransaction {
  const transaction = parseHePaidTransaction(data);
  if (!transaction) throw invalidResponse();
  return transaction;
}

/**
 * List transfers into a virtual account, newest first. Used by reconciliation
 * to recover credits whose webhook was missed or delayed.
 */
export async function listHePaidVirtualAccountTransactions(
  client: HePaidClient,
  reference: string,
  options: HePaidListTransactionsOptions = {},
): Promise<HePaidTransactionPage> {
  if (typeof reference !== "string" || !reference.trim()) {
    throw new HePaidError("invalid_request", "Invalid HePaid request path.");
  }
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 50;
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  ) {
    throw new HePaidError(
      "invalid_request",
      "Invalid HePaid pagination parameters.",
    );
  }
  const data = await client.request<unknown>(
    `/virtual-accounts/${encodeURIComponent(reference)}/transactions?page=${page}&pageSize=${pageSize}`,
  );
  const parsedPage = pagedTransactionsSchema.safeParse(data);
  if (!parsedPage.success) throw invalidResponse();
  const items = parsedPage.data.items.map((item) => {
    const transaction = parseHePaidTransaction(item);
    if (!transaction) throw invalidResponse();
    return transaction;
  });
  return {
    items,
    page: parsedPage.data.page ?? page,
    pageSize: parsedPage.data.pageSize ?? pageSize,
    totalCount: parsedPage.data.totalCount ?? items.length,
  };
}

/**
 * Ask the gateway for the latest status of a transaction. Writes require a
 * fresh Idempotency-Key for each logical verification call.
 */
export async function verifyHePaidTransaction(
  client: HePaidClient,
  reference: string,
  idempotencyKey: string,
): Promise<HePaidTransaction> {
  if (typeof reference !== "string" || !reference.trim()) {
    throw new HePaidError("invalid_request", "Invalid HePaid request path.");
  }
  const data = await client.request<unknown>(
    `/transactions/${encodeURIComponent(reference)}/verify`,
    {
      method: "POST",
      idempotencyKey,
    },
  );
  return parseTransactionOrThrow(data);
}
