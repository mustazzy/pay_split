import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, authzErrorResponse } from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { splitRuleErrorResponse } from "@/lib/split-rules/errors";
import { previewSplitRule } from "@/lib/split-rules/service";

const ruleIdSchema = z.string().uuid();

export async function GET(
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

    const preview = await previewSplitRule(session.user.id, parsedId.data);
    return NextResponse.json({ data: { preview } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const ruleError = splitRuleErrorResponse(error);
    if (ruleError) return ruleError;
    throw error;
  }
}
