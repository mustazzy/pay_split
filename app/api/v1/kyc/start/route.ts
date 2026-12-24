import { NextResponse } from "next/server";
import {
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { kycErrorResponse } from "@/lib/kyc/errors";
import { startVerification } from "@/lib/kyc/service";

export async function POST(request: Request) {
  try {
    const session = await requireUser(request);
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;
    const result = await startVerification(session.user.id, parsedBody.body);
    return NextResponse.json(
      {
        data: {
          verification: result.verification,
          challenge: result.challenge,
          resumed: result.resumed,
          created: result.created,
        },
      },
      { status: result.created ? 201 : 200 },
    );
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const kycError = kycErrorResponse(error);
    if (kycError) return kycError;
    throw error;
  }
}
