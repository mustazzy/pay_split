import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, authzErrorResponse } from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { transactionErrorResponse } from "@/lib/transactions/errors";
import { getTransactionDetail } from "@/lib/transactions/service";

const transactionIdSchema = z.string().uuid();

/**
 * Full transaction detail with FR-23 fields, related split rule/execution,
 * provider reference, fees, and reversal links.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const parsedId = transactionIdSchema.safeParse(id);
    if (!parsedId.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        { transactionId: "Enter a valid transaction id." },
      );
    }

    const transaction = await getTransactionDetail(
      session.user.id,
      parsedId.data,
    );
    return NextResponse.json({ data: { transaction } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const transactionError = transactionErrorResponse(error);
    if (transactionError) return transactionError;
    throw error;
  }
}
