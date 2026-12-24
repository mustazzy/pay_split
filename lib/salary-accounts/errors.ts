import "server-only";
import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/http";

export class SalaryAccountError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string>,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "SalaryAccountError";
  }
}

export function salaryAccountErrorResponse(
  error: unknown,
): NextResponse | null {
  if (!(error instanceof SalaryAccountError)) return null;
  const response = apiError(
    error.status,
    error.code,
    error.message,
    error.fields,
  );
  if (error.retryAfterSeconds) {
    response.headers.set("Retry-After", String(error.retryAfterSeconds));
  }
  return response;
}
