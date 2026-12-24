import "server-only";
import { z } from "zod";
import type { HePaidClient } from "./client";
import { HePaidError } from "./errors";

export type HePaidTransferStatus =
  | "Pending"
  | "Processing"
  | "Succeeded"
  | "Failed"
  | "Reversed";

export interface HePaidBank {
  code: string;
  name: string;
  logoUrl: string | null;
}

export interface HePaidResolveBankAccountInput {
  currency?: string;
  bankCode: string;
  accountNumber: string;
}

export interface HePaidResolvedBankAccount {
  bankCode: string;
  accountNumber: string;
  accountName: string;
  bankName: string | null;
}

export interface HePaidTransferRecipientInput {
  bankCode: string;
  bankName?: string | null;
  accountNumber: string;
  accountName: string;
}

export interface HePaidCreateTransferInput {
  reference: string;
  amount: number;
  currency: string;
  recipient: HePaidTransferRecipientInput;
  narration: string;
  metadata?: Record<string, string> | null;
  sourceWallet?: string | null;
}

export interface HePaidTransferRecipient {
  bankCode: string;
  bankName: string | null;
  accountNumber: string;
  accountName: string;
}

export interface HePaidTransfer {
  id: string;
  reference: string;
  batchReference: string | null;
  sourceWallet: string | null;
  mode: "Test" | "Live" | null;
  status: HePaidTransferStatus;
  amount: number;
  currency: string;
  fee: number;
  recipient: HePaidTransferRecipient;
  narration: string;
  metadata: Record<string, string> | null;
  gateway: string | null;
  failureReason: string | null;
  productId: string | null;
  organizationId: string | null;
  createdAt: string | null;
  completedAt: string | null;
}

export interface HePaidTransferPage {
  items: HePaidTransfer[];
  page: number;
  pageSize: number;
  totalCount: number;
}

export interface HePaidListTransfersOptions {
  page?: number;
  pageSize?: number;
  status?: HePaidTransferStatus;
  batch?: string;
}

const nullableString = z.string().nullable().optional();
const TRANSFER_STATUSES = [
  "Pending",
  "Processing",
  "Succeeded",
  "Failed",
  "Reversed",
] as const;
const REFERENCE_RE = /^[A-Za-z0-9_.:-]+$/;

const bankSchema = z
  .object({
    code: z.string().min(1).max(20),
    name: z.string().min(1),
    logoUrl: nullableString,
  })
  .passthrough();

const resolvedAccountSchema = z
  .object({
    bankCode: z.string().min(1),
    accountNumber: z.string().min(1),
    accountName: z.string().min(1),
    bankName: nullableString,
  })
  .passthrough();

const transferRecipientSchema = z
  .object({
    bankCode: z.string().min(1),
    bankName: nullableString,
    accountNumber: z.string().min(1),
    accountName: z.string().min(1),
  })
  .passthrough();

export const hePaidTransferSchema = z
  .object({
    id: z.string().min(1),
    reference: z.string().min(1),
    batchReference: nullableString,
    sourceWallet: nullableString,
    mode: z.enum(["Test", "Live"]).nullable().optional(),
    status: z.enum(TRANSFER_STATUSES),
    amount: z.number().int().nonnegative(),
    currency: z.string().min(3).max(3),
    fee: z.number().int().nonnegative().nullable().optional(),
    recipient: transferRecipientSchema,
    narration: z.string(),
    metadata: z.record(z.string(), z.string()).nullable().optional(),
    gateway: nullableString,
    failureReason: nullableString,
    productId: nullableString,
    organizationId: nullableString,
    createdAt: nullableString,
    completedAt: nullableString,
  })
  .passthrough();

const pagedTransfersSchema = z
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

function invalidRequest(message = "Invalid HePaid request fields."): HePaidError {
  return new HePaidError("invalid_request", message);
}

function normalizeCurrency(currency: string | undefined): string {
  const value = (currency ?? "NGN").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(value)) {
    throw invalidRequest("Invalid currency.");
  }
  return value;
}

export function parseHePaidTransfer(data: unknown): HePaidTransfer | null {
  const parsed = hePaidTransferSchema.safeParse(data);
  if (!parsed.success) return null;
  const value = parsed.data;
  return {
    id: value.id,
    reference: value.reference,
    batchReference: value.batchReference ?? null,
    sourceWallet: value.sourceWallet ?? null,
    mode: value.mode ?? null,
    status: value.status,
    amount: value.amount,
    currency: value.currency,
    fee: value.fee ?? 0,
    recipient: {
      bankCode: value.recipient.bankCode,
      bankName: value.recipient.bankName ?? null,
      accountNumber: value.recipient.accountNumber,
      accountName: value.recipient.accountName,
    },
    narration: value.narration,
    metadata: value.metadata ?? null,
    gateway: value.gateway ?? null,
    failureReason: value.failureReason ?? null,
    productId: value.productId ?? null,
    organizationId: value.organizationId ?? null,
    createdAt: value.createdAt ?? null,
    completedAt: value.completedAt ?? null,
  };
}

function parseTransferOrThrow(data: unknown): HePaidTransfer {
  const transfer = parseHePaidTransfer(data);
  if (!transfer) throw invalidResponse();
  return transfer;
}

/** List the banks transfers can go to. Cached by HePaid for a day. */
export async function listHePaidBanks(
  client: HePaidClient,
  currency = "NGN",
): Promise<HePaidBank[]> {
  const normalizedCurrency = normalizeCurrency(currency);
  const data = await client.request<unknown>(
    `/banks?currency=${encodeURIComponent(normalizedCurrency)}`,
  );
  const parsed = z.array(bankSchema).safeParse(data);
  if (!parsed.success) throw invalidResponse();
  return parsed.data.map((bank) => ({
    code: bank.code,
    name: bank.name,
    logoUrl: bank.logoUrl ?? null,
  }));
}

/** Name enquiry for a bank account. Needs a secret key. */
export async function resolveHePaidBankAccount(
  client: HePaidClient,
  input: HePaidResolveBankAccountInput,
): Promise<HePaidResolvedBankAccount> {
  const currency = normalizeCurrency(input.currency);
  const bankCode = input.bankCode?.trim();
  const accountNumber = input.accountNumber?.trim();
  if (!bankCode || bankCode.length > 20) {
    throw invalidRequest("Invalid bank code.");
  }
  if (!accountNumber || accountNumber.length > 20) {
    throw invalidRequest("Invalid account number.");
  }
  const params = new URLSearchParams({
    currency,
    bankCode,
    accountNumber,
  });
  const data = await client.request<unknown>(
    `/banks/resolve?${params.toString()}`,
  );
  const parsed = resolvedAccountSchema.safeParse(data);
  if (!parsed.success) throw invalidResponse();
  return {
    bankCode: parsed.data.bankCode,
    accountNumber: parsed.data.accountNumber,
    accountName: parsed.data.accountName,
    bankName: parsed.data.bankName ?? null,
  };
}

/**
 * Create a transfer. `idempotencyKey` is sent as the required
 * `Idempotency-Key` header; retrying with the same key returns the first
 * transfer instead of sending twice.
 */
export async function createHePaidTransfer(
  client: HePaidClient,
  input: HePaidCreateTransferInput,
  idempotencyKey: string,
): Promise<HePaidTransfer> {
  if (
    typeof input.reference !== "string" ||
    input.reference.length === 0 ||
    input.reference.length > 100 ||
    !REFERENCE_RE.test(input.reference)
  ) {
    throw invalidRequest("Invalid transfer reference.");
  }
  if (
    !Number.isSafeInteger(input.amount) ||
    input.amount < 100 ||
    input.amount > 10_000_000_000
  ) {
    throw invalidRequest("Invalid transfer amount.");
  }
  const currency = normalizeCurrency(input.currency);
  if (
    !input.recipient ||
    typeof input.recipient.bankCode !== "string" ||
    !input.recipient.bankCode.trim() ||
    typeof input.recipient.accountNumber !== "string" ||
    !/^\d{10}$/.test(input.recipient.accountNumber) ||
    typeof input.recipient.accountName !== "string" ||
    !input.recipient.accountName.trim()
  ) {
    throw invalidRequest("Invalid transfer recipient.");
  }
  if (
    typeof input.narration !== "string" ||
    input.narration.length > 100
  ) {
    throw invalidRequest("Invalid transfer narration.");
  }
  const data = await client.request<unknown>("/transfers", {
    method: "POST",
    body: {
      ...input,
      currency,
      metadata: input.metadata ?? undefined,
    },
    idempotencyKey,
  });
  return parseTransferOrThrow(data);
}

/** Fetch a transfer by the caller-supplied reference (or HePaid id). */
export async function getHePaidTransfer(
  client: HePaidClient,
  reference: string,
): Promise<HePaidTransfer> {
  if (typeof reference !== "string" || !reference.trim()) {
    throw invalidRequest("Invalid HePaid request path.");
  }
  const data = await client.request<unknown>(
    `/transfers/${encodeURIComponent(reference)}`,
  );
  return parseTransferOrThrow(data);
}

/** List transfers, newest first. */
export async function listHePaidTransfers(
  client: HePaidClient,
  options: HePaidListTransfersOptions = {},
): Promise<HePaidTransferPage> {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 25;
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  ) {
    throw invalidRequest("Invalid HePaid pagination parameters.");
  }
  if (
    options.status !== undefined &&
    !(TRANSFER_STATUSES as readonly string[]).includes(options.status)
  ) {
    throw invalidRequest("Invalid transfer status.");
  }
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (options.status) params.set("status", options.status);
  if (options.batch) params.set("batch", options.batch);
  const data = await client.request<unknown>(
    `/transfers?${params.toString()}`,
  );
  const parsedPage = pagedTransfersSchema.safeParse(data);
  if (!parsedPage.success) throw invalidResponse();
  const items = parsedPage.data.items.map((item) => {
    const transfer = parseHePaidTransfer(item);
    if (!transfer) throw invalidResponse();
    return transfer;
  });
  return {
    items,
    page: parsedPage.data.page ?? page,
    pageSize: parsedPage.data.pageSize ?? pageSize,
    totalCount: parsedPage.data.totalCount ?? items.length,
  };
}
