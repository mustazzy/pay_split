import { z } from "zod";
import { apiError, authzErrorResponse } from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import {
  receiptFilename,
  renderReceiptPdf,
} from "@/lib/transactions/documents";
import { transactionErrorResponse } from "@/lib/transactions/errors";
import { getTransactionReceipt } from "@/lib/transactions/receipts";

const transactionIdSchema = z.string().uuid();

/**
 * Download a receipt PDF for a completed transaction, generated from the
 * authoritative ledger record. Unsupported or incomplete transactions return
 * a 409 JSON error instead of a receipt.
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

    const receipt = await getTransactionReceipt(
      session.user.id,
      parsedId.data,
    );
    const pdf = await renderReceiptPdf(receipt);
    return new Response(Buffer.from(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${receiptFilename(
          receipt.transaction.reference,
        )}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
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
