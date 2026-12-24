import { NextResponse } from "next/server";
import { apiError, authzErrorResponse } from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import { splitExecutionErrorResponse } from "@/lib/splits/errors";
import { listSplitExecutions } from "@/lib/splits/history";
import { splitExecutionListQuerySchema } from "@/lib/splits/validation";

/**
 * List the signed-in user's split execution history with totals and status.
 * Supports status/trigger filters and limit/offset pagination.
 */
export async function GET(request: Request) {
  try {
    const session = await requireUser(request);
    const url = new URL(request.url);
    const rawQuery: Record<string, string> = {};
    for (const key of ["limit", "offset", "status", "trigger"] as const) {
      const value = url.searchParams.get(key);
      if (value !== null) rawQuery[key] = value;
    }

    const parsedQuery = splitExecutionListQuerySchema.safeParse(rawQuery);
    if (!parsedQuery.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsedQuery.error),
      );
    }

    const history = await listSplitExecutions(
      session.user.id,
      parsedQuery.data,
    );
    return NextResponse.json({ data: history });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const splitError = splitExecutionErrorResponse(error);
    if (splitError) return splitError;
    throw error;
  }
}
