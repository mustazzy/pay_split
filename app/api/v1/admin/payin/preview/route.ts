import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, authzErrorResponse } from "@/lib/api/http";
import { getAdminPayInPreview } from "@/lib/admin/payins";
import { requireAdmin } from "@/lib/auth/guards";

const userIdSchema = z.string().trim().min(1).max(128);

export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    const url = new URL(request.url);
    const userId = userIdSchema.safeParse(url.searchParams.get("userId"));
    if (!userId.success) {
      return apiError(400, "VALIDATION_ERROR", "A valid userId is required.");
    }
    const amountParam = url.searchParams.get("amountMinor");
    let amountMinor: number | null = null;
    if (amountParam !== null && amountParam !== "") {
      const parsedAmount = Number(amountParam);
      if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0) {
        return apiError(
          400,
          "VALIDATION_ERROR",
          "amountMinor must be a positive integer.",
        );
      }
      amountMinor = parsedAmount;
    }
    const preview = await getAdminPayInPreview(userId.data, amountMinor);
    if (!preview) {
      return apiError(404, "NOT_FOUND", "User not found.");
    }
    return NextResponse.json({ data: preview });
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
