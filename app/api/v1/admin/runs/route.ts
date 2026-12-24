import { NextResponse } from "next/server";
import { apiError, authzErrorResponse } from "@/lib/api/http";
import { listAdminRuns } from "@/lib/admin/payins";
import { requireAdmin } from "@/lib/auth/guards";

const STATUSES = [
  "pending",
  "confirmed",
  "split_pending",
  "completed",
  "failed",
] as const;

function parsePositiveInt(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    const url = new URL(request.url);
    const statusParam = url.searchParams.get("status");
    let status: (typeof STATUSES)[number] | "all" = "all";
    if (statusParam && statusParam !== "all") {
      if (!STATUSES.includes(statusParam as (typeof STATUSES)[number])) {
        return apiError(400, "VALIDATION_ERROR", "Invalid status filter.");
      }
      status = statusParam as (typeof STATUSES)[number];
    }
    const result = await listAdminRuns({
      q: url.searchParams.get("q") ?? undefined,
      status,
      limit: parsePositiveInt(url.searchParams.get("limit")),
      offset: parsePositiveInt(url.searchParams.get("offset")),
    });
    return NextResponse.json({ data: result });
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
