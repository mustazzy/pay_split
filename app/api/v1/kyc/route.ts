import { NextResponse } from "next/server";
import { authzErrorResponse } from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { kycErrorResponse } from "@/lib/kyc/errors";
import { getKycOverview } from "@/lib/kyc/service";

export async function GET(request: Request) {
  try {
    const session = await requireUser(request);
    const kyc = await getKycOverview(session.user.id);
    return NextResponse.json({ data: { kyc } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const kycError = kycErrorResponse(error);
    if (kycError) return kycError;
    throw error;
  }
}
