import { NextResponse } from "next/server";
import { authzErrorResponse } from "@/lib/api/http";
import { getAdminOverview } from "@/lib/admin/users";
import { requireAdmin } from "@/lib/auth/guards";

export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    const overview = await getAdminOverview();
    return NextResponse.json({ data: overview });
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
