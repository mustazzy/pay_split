import { NextResponse } from "next/server";
import { z } from "zod";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import { kycEligibilityErrorResponse } from "@/lib/kyc/eligibility";
import { transferErrorResponse } from "@/lib/transfers/errors";
import { initiateTransferForAllocation } from "@/lib/transfers/service";

const createTransferSchema = z.object({
  allocationId: z.string().uuid(),
});

export async function POST(request: Request) {
  try {
    const session = await requireUser(request);
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = createTransferSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const result = await initiateTransferForAllocation(
      parsed.data.allocationId,
      { userId: session.user.id },
    );
    return NextResponse.json(
      { data: { transfer: result.transfer } },
      { status: result.created ? 201 : 200 },
    );
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const eligibility = kycEligibilityErrorResponse(error);
    if (eligibility) return eligibility;
    const transferError = transferErrorResponse(error);
    if (transferError) return transferError;
    throw error;
  }
}
