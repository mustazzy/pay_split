import { NextResponse } from "next/server";
import { apiError, authzErrorResponse } from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import {
  renderStatementCsv,
  renderStatementPdf,
  statementFilename,
} from "@/lib/transactions/documents";
import { transactionErrorResponse } from "@/lib/transactions/errors";
import { getStatement } from "@/lib/transactions/statements";
import { statementQuerySchema } from "@/lib/transactions/validation";

/**
 * Download an account statement for a UTC date range as CSV or PDF, or request
 * the JSON form for previewing summary totals. Every transaction in the range
 * is included and totals reconcile with the listed rows.
 */
export async function GET(request: Request) {
  try {
    const session = await requireUser(request);
    const url = new URL(request.url);
    const rawQuery: Record<string, string> = {};
    for (const key of ["from", "to", "format"] as const) {
      const value = url.searchParams.get(key);
      if (value !== null && value !== "") rawQuery[key] = value;
    }

    const parsedQuery = statementQuerySchema.safeParse(rawQuery);
    if (!parsedQuery.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsedQuery.error),
      );
    }

    const { from, to } = parsedQuery.data;
    const format = parsedQuery.data.format ?? "csv";
    const statement = await getStatement(session.user.id, { from, to });

    if (format === "json") {
      return NextResponse.json({ data: statement });
    }

    const totalsHeaders = {
      "X-Statement-Transaction-Count": String(
        statement.summary.transactionCount,
      ),
      "X-Statement-Total-Minor": String(statement.summary.totalAmountMinor),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    };

    if (format === "csv") {
      const csv = renderStatementCsv(statement);
      return new Response(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${statementFilename(
            from,
            to,
            "csv",
          )}"`,
          ...totalsHeaders,
        },
      });
    }

    const pdf = await renderStatementPdf(statement);
    return new Response(Buffer.from(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${statementFilename(
          from,
          to,
          "pdf",
        )}"`,
        ...totalsHeaders,
      },
    });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const transactionError = transactionErrorResponse(error);
    if (transactionError) return transactionError;
    throw error;
  }
}
