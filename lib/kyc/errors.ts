import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/http";

export class KycError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string>,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "KycError";
  }
}

export function kycErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof KycError) {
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
  return null;
}
