import "server-only";
import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/http";

export class TransactionError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "TransactionError";
  }
}

export function transactionErrorResponse(error: unknown): NextResponse | null {
  if (!(error instanceof TransactionError)) return null;
  return apiError(error.status, error.code, error.message, error.fields);
}
