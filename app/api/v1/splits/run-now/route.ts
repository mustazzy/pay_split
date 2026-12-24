import { NextResponse } from "next/server";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import { kycEligibilityErrorResponse } from "@/lib/kyc/eligibility";
import { splitExecutionErrorResponse } from "@/lib/splits/errors";
import { runSplitNow } from "@/lib/splits/service";
import { runSplitNowSchema } from "@/lib/splits/validation";

/**
 * Execute a reviewed manual Run Now split. Requires an Idempotency-Key header
 * and confirmation fields that match a freshly recomputed plan.
 */
export async function POST(request: Request) {
  try {
    const session = await requireUser(request);
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = runSplitNowSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const result = await runSplitNow({
      userId: session.user.id,
      idempotencyKey: request.headers.get("Idempotency-Key"),
      ...parsed.data,
    });
    return NextResponse.json(
      { data: { execution: result.execution } },
      { status: result.created ? 201 : 200 },
    );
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
