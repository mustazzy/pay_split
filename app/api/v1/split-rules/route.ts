import { NextResponse } from "next/server";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import { splitRuleErrorResponse } from "@/lib/split-rules/errors";
import {
  createSplitRule,
  listSplitRules,
} from "@/lib/split-rules/service";
import {
  createSplitRuleSchema,
  splitRuleListQuerySchema,
} from "@/lib/split-rules/validation";

export async function GET(request: Request) {
  try {
    const session = await requireUser(request);
    const url = new URL(request.url);
    const rawStatus = url.searchParams.get("status");
    const parsedQuery = splitRuleListQuerySchema.safeParse(
      rawStatus === null ? {} : { status: rawStatus },
    );
    if (!parsedQuery.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsedQuery.error),
      );
    }

    const rules = await listSplitRules(session.user.id, {
      status: parsedQuery.data.status,
    });
    return NextResponse.json({ data: { rules } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const ruleError = splitRuleErrorResponse(error);
    if (ruleError) return ruleError;
    throw error;
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireUser(request);
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = createSplitRuleSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const rule = await createSplitRule({
      userId: session.user.id,
      ...parsed.data,
    });
    return NextResponse.json({ data: { rule } }, { status: 201 });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const ruleError = splitRuleErrorResponse(error);
    if (ruleError) return ruleError;
    throw error;
  }
}
