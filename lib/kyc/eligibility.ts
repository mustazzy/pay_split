import "server-only";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { nextStepForKycStatus, type KycStatus } from "@/lib/kyc/status";

export interface FinancialEligibility {
  eligible: boolean;
  kycStatus: KycStatus;
  reason: "KYC_NOT_APPROVED" | null;
  message: string | null;
  nextStep: string | null;
}

export class KycEligibilityError extends Error {
  constructor(public readonly eligibility: FinancialEligibility) {
    super(
      eligibility.message ??
        "Verify your identity to unlock this financial action.",
    );
    this.name = "KycEligibilityError";
  }

  get status(): 403 {
    return 403;
  }

  get code(): "KYC_NOT_APPROVED" {
    return "KYC_NOT_APPROVED";
  }
}

/**
 * Read the persisted KYC status and derive whether the user may perform
 * restricted financial actions. Only `approved` is eligible: every other
 * status (including `pending_review` and `reverification_required`) is blocked.
 */
export async function getFinancialEligibility(
  userId: string,
): Promise<FinancialEligibility> {
  const [row] = await getDb()
    .select({ kycStatus: schema.userProfiles.kycStatus })
    .from(schema.userProfiles)
    .where(eq(schema.userProfiles.userId, userId))
    .limit(1);
  const kycStatus: KycStatus = row?.kycStatus ?? "not_started";
  if (kycStatus === "approved") {
    return {
      eligible: true,
      kycStatus,
      reason: null,
      message: null,
      nextStep: null,
    };
  }
  return {
    eligible: false,
    kycStatus,
    reason: "KYC_NOT_APPROVED",
    message: "Verify your identity to unlock this financial action.",
    nextStep: nextStepForKycStatus(kycStatus),
  };
}

/**
 * Backend eligibility guard for every restricted financial action
 * (rule activation/execution, beneficiary transfers, wallet-to-salary
 * movement, salary account provisioning, admin pay-in).
 *
 * Call this with the authenticated session's user id before performing the
 * action. It throws a 403 `KycEligibilityError` when KYC is not approved.
 */
export async function requireEligibleFinancialUser(
  userId: string,
): Promise<FinancialEligibility & { eligible: true }> {
  const eligibility = await getFinancialEligibility(userId);
  if (!eligibility.eligible) {
    throw new KycEligibilityError(eligibility);
  }
  return { ...eligibility, eligible: true };
}

export function kycEligibilityErrorResponse(
  error: unknown,
): NextResponse | null {
  if (!(error instanceof KycEligibilityError)) return null;
  return NextResponse.json(
    {
      error: {
        code: error.code,
        message: error.message,
        details: {
          kycStatus: error.eligibility.kycStatus,
          nextStep: error.eligibility.nextStep,
        },
      },
    },
    { status: error.status },
  );
}
