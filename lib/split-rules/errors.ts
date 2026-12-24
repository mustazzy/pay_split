import "server-only";
import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/http";

export class SplitRuleError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "SplitRuleError";
  }
}

export function splitRuleErrorResponse(error: unknown): NextResponse | null {
  if (!(error instanceof SplitRuleError)) return null;
  return apiError(error.status, error.code, error.message, error.fields);
}
