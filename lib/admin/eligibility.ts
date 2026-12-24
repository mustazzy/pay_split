import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import type { AdminEligibility, AdminKycStatus } from "./view-types";

export interface EligibilityInput {
  kycStatus: AdminKycStatus;
  hasSalaryAccount: boolean;
  salaryAccountStatus: string | null;
  hasAccountNumber: boolean;
}

/**
 * FR-30 / FR-32: only a KYC-approved customer with a successfully provisioned
 * salary account can receive an admin-initiated salary pay-in. The reason is
 * returned so the admin UI can explain why a user is not selectable.
 */
export function derivePayInEligibility(input: EligibilityInput): AdminEligibility {
  if (input.kycStatus !== "approved") {
    return {
      eligible: false,
      reasonCode: "KYC_NOT_APPROVED",
      reason: `KYC is not approved (${input.kycStatus.replaceAll("_", " ")}).`,
    };
  }
  if (!input.hasSalaryAccount) {
    return {
      eligible: false,
      reasonCode: "NO_SALARY_ACCOUNT",
      reason: "No salary account has been provisioned.",
    };
  }
  if (input.salaryAccountStatus !== "active") {
    return {
      eligible: false,
      reasonCode: "SALARY_ACCOUNT_NOT_ACTIVE",
      reason: `Salary account is ${input.salaryAccountStatus ?? "unavailable"}.`,
    };
  }
  if (!input.hasAccountNumber) {
    return {
      eligible: false,
      reasonCode: "SALARY_ACCOUNT_INCOMPLETE",
      reason: "Salary account has no account number yet.",
    };
  }
  return { eligible: true, reasonCode: null, reason: null };
}

export async function getAdminPayInEligibility(
  userId: string,
): Promise<AdminEligibility> {
  const db = getDb();
  const [profile] = await db
    .select({ kycStatus: schema.userProfiles.kycStatus })
    .from(schema.userProfiles)
    .where(eq(schema.userProfiles.userId, userId))
    .limit(1);
  const [account] = await db
    .select({
      status: schema.salaryAccounts.status,
      accountNumber: schema.salaryAccounts.accountNumber,
    })
    .from(schema.salaryAccounts)
    .where(eq(schema.salaryAccounts.userId, userId))
    .limit(1);

  return derivePayInEligibility({
    kycStatus: profile?.kycStatus ?? "not_started",
    hasSalaryAccount: Boolean(account),
    salaryAccountStatus: account?.status ?? null,
    hasAccountNumber: Boolean(account?.accountNumber),
  });
}
