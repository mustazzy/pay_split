import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, authzErrorResponse } from "@/lib/api/http";
import { getAdminUserDetail } from "@/lib/admin/users";
import { requireAdmin } from "@/lib/auth/guards";

const userIdSchema = z.string().trim().min(1).max(128);

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAdmin(request);
    const { id } = await params;
    const parsed = userIdSchema.safeParse(id);
    if (!parsed.success) {
      return apiError(400, "VALIDATION_ERROR", "Invalid user id.");
    }
    const detail = await getAdminUserDetail(parsed.data);
    if (!detail) {
      return apiError(404, "NOT_FOUND", "User not found.");
    }
    return NextResponse.json({ data: detail });
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
