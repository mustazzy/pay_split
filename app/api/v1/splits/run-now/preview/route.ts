import { NextResponse } from "next/server";
import { authzErrorResponse } from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { kycEligibilityErrorResponse } from "@/lib/kyc/eligibility";
import { splitExecutionErrorResponse } from "@/lib/splits/errors";
import { previewManualSplit } from "@/lib/splits/service";

/**
 * Preview the next manual Run Now plan using only currently available
 * unallocated salary funds. The returned review token must be echoed back
 * with the explicit confirmation POST.
 */
export async function GET(request: Request) {
  try {
    const session = await requireUser(request);
    const preview = await previewManualSplit(session.user.id);
    return NextResponse.json({ data: { preview } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const eligibility = kycEligibilityErrorResponse(error);
    if (eligibility) return eligibility;
    const splitError = splitExecutionErrorResponse(error);
    if (splitError) return splitError;
    throw error;
  }
}
