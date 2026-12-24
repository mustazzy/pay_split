import { NextResponse } from "next/server";
import { authzErrorResponse } from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { kycErrorResponse } from "@/lib/kyc/errors";
import { resendVerificationCode } from "@/lib/kyc/service";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const result = await resendVerificationCode(session.user.id, id);
    return NextResponse.json({ data: result });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const kycError = kycErrorResponse(error);
    if (kycError) return kycError;
    throw error;
  }
}
