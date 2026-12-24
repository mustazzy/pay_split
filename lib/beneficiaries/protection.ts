import "server-only";
import {
  decryptSensitive,
  encryptSensitive,
} from "@/lib/crypto/encryption";
import type * as schema from "@/lib/db/schema";
import { maskAccountNumber } from "@/lib/security/masking";

const BENEFICIARY_ACCOUNT_CONTEXT = "beneficiary_account_number:v1";

export class BeneficiaryProtectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BeneficiaryProtectionError";
  }
}

export type BeneficiaryRow = typeof schema.beneficiaries.$inferSelect;

import type { BeneficiaryView } from "./view-types";

export interface ProtectedBeneficiaryAccount {
  accountNumberMasked: string;
  accountNumberEncrypted: string;
}

export type { BeneficiaryView } from "./view-types";

/**
 * Validate and normalise a Nigerian bank account number (10 digits).
 * Error messages never include the entered value.
 */
export function normalizeAccountNumber(value: string): string {
  if (typeof value !== "string") {
    throw new BeneficiaryProtectionError("Enter a valid 10-digit account number.");
  }
  const digits = value.replace(/[\s-]/g, "");
  if (!/^\d{10}$/.test(digits)) {
    throw new BeneficiaryProtectionError("Enter a valid 10-digit account number.");
  }
  return digits;
}

/**
 * Produce the only fields safe to persist for a beneficiary account number:
 * the AES-256-GCM ciphertext and the masked display value. The full number is
 * never stored in plaintext.
 */
export function protectBeneficiaryAccountNumber(
  accountNumber: string,
): ProtectedBeneficiaryAccount {
  const normalized = normalizeAccountNumber(accountNumber);
  return {
    accountNumberMasked: maskAccountNumber(normalized),
    accountNumberEncrypted: encryptSensitive(
      normalized,
      BENEFICIARY_ACCOUNT_CONTEXT,
    ),
  };
}

/** Server-side reveal for payment execution. Never return this to clients. */
export function revealBeneficiaryAccountNumber(
  accountNumberEncrypted: string,
): string {
  try {
    return decryptSensitive(accountNumberEncrypted, BENEFICIARY_ACCOUNT_CONTEXT);
  } catch {
    throw new BeneficiaryProtectionError(
      "Unable to read the saved beneficiary account number.",
    );
  }
}

/**
 * Client/API-safe beneficiary shape. Deliberately excludes the full account
 * number and the encrypted column.
 */
export function toBeneficiaryView(row: BeneficiaryRow): BeneficiaryView {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    bankCode: row.bankCode,
    bankName: row.bankName,
    accountNumberMasked: row.accountNumberMasked,
    accountName: row.accountName,
    narration: row.narration,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
