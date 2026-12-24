import "server-only";
import { z } from "zod";
import type { HePaidClient } from "./client";
import { HePaidError } from "./errors";

export type HePaidIdentityType = "Bvn" | "Nin";

export interface HePaidVirtualAccountIdentityInput {
  type: HePaidIdentityType;
  number: string;
}

export interface HePaidCreateVirtualAccountInput {
  reference: string;
  customer: {
    email: string;
    name?: string;
    externalId?: string;
  };
  accountName?: string;
  currency?: string;
  identity?: HePaidVirtualAccountIdentityInput;
  identities?: HePaidVirtualAccountIdentityInput[];
  preferredBanks?: string[];
  metadata?: Record<string, string>;
}

export interface HePaidVirtualAccountNumber {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string | null;
}

export interface HePaidVirtualAccount {
  id: string;
  reference: string;
  mode: "Test" | "Live";
  status: "Pending" | "Active" | "Deallocated" | "Failed";
  currency: string;
  accountName: string | null;
  accounts: HePaidVirtualAccountNumber[];
  identityType: "None" | "Bvn" | "Nin" | "Both" | null;
  gateway: string | null;
  metadata: Record<string, string> | null;
  failureReason: string | null;
  productId: string | null;
  organizationId: string | null;
  createdAt: string | null;
  deallocatedAt: string | null;
}

const accountNumberSchema = z.object({
  bankCode: z.string(),
  bankName: z.string(),
  accountNumber: z.string(),
  accountName: z.string().nullable().optional(),
});

const virtualAccountSchema = z.object({
  id: z.string().min(1),
  reference: z.string().min(1),
  mode: z.enum(["Test", "Live"]),
  status: z.enum(["Pending", "Active", "Deallocated", "Failed"]),
  currency: z.string().min(1),
  accountName: z.string().nullable().optional(),
  accounts: z.array(accountNumberSchema).optional().default([]),
  identityType: z.enum(["None", "Bvn", "Nin", "Both"]).nullable().optional(),
  gateway: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.string()).nullable().optional(),
  failureReason: z.string().nullable().optional(),
  productId: z.string().nullable().optional(),
  organizationId: z.string().nullable().optional(),
  createdAt: z.string().nullable().optional(),
  deallocatedAt: z.string().nullable().optional(),
});

function invalidResponse(): HePaidError {
  return new HePaidError(
    "invalid_response",
    "HePaid returned an invalid response.",
  );
}

function parseVirtualAccount(data: unknown): HePaidVirtualAccount {
  const parsed = virtualAccountSchema.safeParse(data);
  if (!parsed.success) {
    throw invalidResponse();
  }
  const value = parsed.data;
  return {
    id: value.id,
    reference: value.reference,
    mode: value.mode,
    status: value.status,
    currency: value.currency,
    accountName: value.accountName ?? null,
    accounts: value.accounts.map((account) => ({
      bankCode: account.bankCode,
      bankName: account.bankName,
      accountNumber: account.accountNumber,
      accountName: account.accountName ?? null,
    })),
    identityType: value.identityType ?? null,
    gateway: value.gateway ?? null,
    metadata: value.metadata ?? null,
    failureReason: value.failureReason ?? null,
    productId: value.productId ?? null,
    organizationId: value.organizationId ?? null,
    createdAt: value.createdAt ?? null,
    deallocatedAt: value.deallocatedAt ?? null,
  };
}

/**
 * Reserve a virtual account. `idempotencyKey` is sent as the required
 * `Idempotency-Key` header; repeating the same key with the same body returns
 * the stored provider response instead of opening another account.
 */
export async function createHePaidVirtualAccount(
  client: HePaidClient,
  input: HePaidCreateVirtualAccountInput,
  idempotencyKey: string,
): Promise<HePaidVirtualAccount> {
  const data = await client.request<unknown>("/virtual-accounts", {
    method: "POST",
    body: input,
    idempotencyKey,
  });
  return parseVirtualAccount(data);
}

/** Fetch a virtual account by the caller-supplied reference. */
export async function getHePaidVirtualAccount(
  client: HePaidClient,
  reference: string,
): Promise<HePaidVirtualAccount> {
  if (!reference.trim()) {
    throw new HePaidError("invalid_request", "Invalid HePaid request path.");
  }
  const data = await client.request<unknown>(
    `/virtual-accounts/${encodeURIComponent(reference)}`,
  );
  return parseVirtualAccount(data);
}
