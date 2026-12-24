import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, authzErrorResponse } from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { splitExecutionErrorResponse } from "@/lib/splits/errors";
import { getSplitExecutionDetail } from "@/lib/splits/history";

const executionIdSchema = z.string().uuid();

/**
 * Full breakdown of one split execution: per-rule snapshot, reasons, linked
 * ledger transactions, transfers and receipts.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const parsedId = executionIdSchema.safeParse(id);
    if (!parsedId.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        { executionId: "Enter a valid split execution id." },
      );
    }

    const execution = await getSplitExecutionDetail(
      session.user.id,
      parsedId.data,
    );
    return NextResponse.json({ data: { execution } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const splitError = splitExecutionErrorResponse(error);
    if (splitError) return splitError;
    throw error;
  }
}
