import { NextResponse } from "next/server";
import { apiError, authzErrorResponse } from "@/lib/api/http";
import { listAdminUsers } from "@/lib/admin/users";
import { requireAdmin } from "@/lib/auth/guards";

function parsePositiveInt(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    const url = new URL(request.url);
    const eligibilityParam = url.searchParams.get("eligibility");
    const eligibility =
      eligibilityParam === "eligible" || eligibilityParam === "ineligible"
        ? eligibilityParam
        : "all";
    if (
      eligibilityParam &&
      eligibilityParam !== "all" &&
      eligibilityParam !== "eligible" &&
      eligibilityParam !== "ineligible"
    ) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Invalid eligibility filter.",
      );
    }

    const result = await listAdminUsers({
      q: url.searchParams.get("q") ?? undefined,
      eligibility,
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
