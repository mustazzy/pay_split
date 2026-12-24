import { NextResponse } from "next/server";
import {
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { kycErrorResponse } from "@/lib/kyc/errors";
import { submitVerificationCode } from "@/lib/kyc/service";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;
    const result = await submitVerificationCode(
      session.user.id,
      id,
      parsedBody.body,
    );
    return NextResponse.json({ data: result });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const kycError = kycErrorResponse(error);
    if (kycError) return kycError;
    throw error;
  }
}
