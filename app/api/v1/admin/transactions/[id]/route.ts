import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, authzErrorResponse } from "@/lib/api/http";
import { getAdminSalaryTransactionDetail } from "@/lib/admin/transactions";
import { requireAdmin } from "@/lib/auth/guards";

const transactionIdSchema = z.string().uuid();

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAdmin(request);
    const { id } = await params;
    const parsed = transactionIdSchema.safeParse(id);
    if (!parsed.success) {
      return apiError(400, "VALIDATION_ERROR", "Invalid transaction id.");
    }
    const detail = await getAdminSalaryTransactionDetail(parsed.data);
    if (!detail) {
      return apiError(404, "NOT_FOUND", "Salary transaction not found.");
    }
    return NextResponse.json({ data: detail });
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
