import { NextResponse } from "next/server";
import { AuthzError } from "@/lib/auth/guards";

export function apiError(
  status: number,
  code: string,
  message: string,
  fields?: Record<string, string>,
): NextResponse {
  return NextResponse.json(
    {
      error: {
        code,
        message,
        ...(fields && Object.keys(fields).length > 0 ? { fields } : {}),
      },
    },
    { status },
  );
}

export async function readJsonBody(
  request: Request,
): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
  try {
    return { ok: true, body: await request.json() };
  } catch {
    return {
      ok: false,
      response: apiError(400, "INVALID_JSON", "Invalid request body."),
    };
  }
}

export function authzErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof AuthzError) {
    return apiError(error.status, error.code, error.message);
  }
  return null;
}
