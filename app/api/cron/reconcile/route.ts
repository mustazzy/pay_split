import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/http";
import { isAuthorizedCronRequest } from "@/lib/cron/auth";
import { runReconciliation } from "@/lib/reconciliation/service";

function parseLimit(request: Request): number | null {
  const raw = new URL(request.url).searchParams.get("limit");
  if (raw === null) return 50;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 200) return null;
  return value;
}

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return apiError(401, "UNAUTHORIZED", "Invalid cron credentials.");
  }

  const limit = parseLimit(request);
  if (limit === null) {
    return apiError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { limit: "Enter an integer between 1 and 200." },
    );
  }

  const result = await runReconciliation({ limit });
  return NextResponse.json({ data: result });
}
