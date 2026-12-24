import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, authzErrorResponse } from "@/lib/api/http";
import { getAdminRunDetail } from "@/lib/admin/payins";
import { requireAdmin } from "@/lib/auth/guards";

const runIdSchema = z.string().uuid();

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAdmin(request);
    const { id } = await params;
    const parsed = runIdSchema.safeParse(id);
    if (!parsed.success) {
      return apiError(400, "VALIDATION_ERROR", "Invalid run id.");
    }
    const detail = await getAdminRunDetail(parsed.data);
    if (!detail) {
      return apiError(404, "NOT_FOUND", "Admin run not found.");
    }
    return NextResponse.json({ data: detail });
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
