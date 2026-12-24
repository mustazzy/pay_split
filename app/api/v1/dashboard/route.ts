import { NextResponse } from "next/server";
import { authzErrorResponse } from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { getDashboardMetrics } from "@/lib/dashboard/service";

/**
 * FR-21 dashboard summary for the signed-in customer. Every number comes from
 * the authoritative ledger and salary services used by the dashboard page, so
 * internal allocations are never counted as new income.
 */
export async function GET(request: Request) {
  try {
    const session = await requireUser(request);
    const metrics = await getDashboardMetrics(session.user.id);
    return NextResponse.json({ data: metrics });
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
