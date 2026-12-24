import { NextResponse } from "next/server";
import { z } from "zod";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import { splitRuleErrorResponse } from "@/lib/split-rules/errors";
import {
  deleteSplitRule,
  getSplitRuleDetail,
  updateSplitRule,
} from "@/lib/split-rules/service";
import { updateSplitRuleSchema } from "@/lib/split-rules/validation";

const ruleIdSchema = z.string().uuid();

function invalidRuleId() {
  return apiError(
    400,
    "VALIDATION_ERROR",
    "Please check the highlighted fields.",
    { ruleId: "Enter a valid split rule id." },
  );
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const parsedId = ruleIdSchema.safeParse(id);
    if (!parsedId.success) return invalidRuleId();

    const url = new URL(request.url);
    const limitParam = url.searchParams.get("historyLimit");
    const historyLimit =
      limitParam !== null && /^\d+$/.test(limitParam)
        ? Number(limitParam)
        : undefined;

    const rule = await getSplitRuleDetail(session.user.id, parsedId.data, {
      historyLimit,
    });
    return NextResponse.json({ data: { rule } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const ruleError = splitRuleErrorResponse(error);
    if (ruleError) return ruleError;
    throw error;
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const parsedId = ruleIdSchema.safeParse(id);
    if (!parsedId.success) return invalidRuleId();

    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = updateSplitRuleSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const rule = await updateSplitRule({
      userId: session.user.id,
      ruleId: parsedId.data,
      ...parsed.data,
    });
    return NextResponse.json({ data: { rule } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const ruleError = splitRuleErrorResponse(error);
    if (ruleError) return ruleError;
    throw error;
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const parsedId = ruleIdSchema.safeParse(id);
    if (!parsedId.success) return invalidRuleId();

    const rule = await deleteSplitRule(session.user.id, parsedId.data);
    return NextResponse.json({ data: { rule } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const ruleError = splitRuleErrorResponse(error);
    if (ruleError) return ruleError;
    throw error;
  }
}
