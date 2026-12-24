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
import { splitRuleErrorResponse } from "@/lib/split-rules/errors";
import { activateSplitRule } from "@/lib/split-rules/service";
import { activateSplitRuleSchema } from "@/lib/split-rules/validation";

const ruleIdSchema = z.string().uuid();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const parsedId = ruleIdSchema.safeParse(id);
    if (!parsedId.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        { ruleId: "Enter a valid split rule id." },
      );
    }

    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = activateSplitRuleSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const rule = await activateSplitRule(session.user.id, parsedId.data);
    return NextResponse.json({ data: { rule } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const eligibility = kycEligibilityErrorResponse(error);
    if (eligibility) return eligibility;
    const ruleError = splitRuleErrorResponse(error);
    if (ruleError) return ruleError;
    throw error;
  }
}
