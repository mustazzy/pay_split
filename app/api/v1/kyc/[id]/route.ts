import { NextResponse } from "next/server";
import { authzErrorResponse } from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { kycErrorResponse } from "@/lib/kyc/errors";
import { getVerificationForUser } from "@/lib/kyc/service";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const url = new URL(request.url);
    const refreshParam = url.searchParams.get("refresh");
    const refresh = refreshParam === "1" || refreshParam === "true";
    const result = await getVerificationForUser(session.user.id, id, {
      refresh,
    });
    return NextResponse.json({ data: result });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const kycError = kycErrorResponse(error);
    if (kycError) return kycError;
    throw error;
  }
}
