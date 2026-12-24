import { NextResponse } from "next/server";
import { apiError, authzErrorResponse } from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import { transactionErrorResponse } from "@/lib/transactions/errors";
import { listTransactions } from "@/lib/transactions/service";
import { transactionListQuerySchema } from "@/lib/transactions/validation";

/**
 * List the signed-in user's transactions newest first with filters for type,
 * status, wallet, beneficiary, date range and search, plus pagination.
 */
export async function GET(request: Request) {
  try {
    const session = await requireUser(request);
    const url = new URL(request.url);
    const rawQuery: Record<string, string> = {};
    for (const key of [
      "limit",
      "offset",
      "type",
      "status",
      "walletId",
      "beneficiaryId",
      "from",
      "to",
      "search",
    ] as const) {
      const value = url.searchParams.get(key);
      if (value !== null && value !== "") rawQuery[key] = value;
    }

    const parsedQuery = transactionListQuerySchema.safeParse(rawQuery);
    if (!parsedQuery.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsedQuery.error),
      );
    }

    const result = await listTransactions(session.user.id, parsedQuery.data);
    return NextResponse.json({ data: result });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const transactionError = transactionErrorResponse(error);
    if (transactionError) return transactionError;
    throw error;
  }
}
