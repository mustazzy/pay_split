import { readApiError } from "@/lib/auth/validation";

export interface ApiClientFailure {
  ok: false;
  status: number;
  message: string;
  code?: string;
  fields?: Record<string, string>;
}

export type ApiClientResult<T> = { ok: true; data: T } | ApiClientFailure;

/**
 * Small client-side JSON fetch wrapper for customer action forms. Network
 * failures and unexpected response shapes become plain user-facing errors.
 */
export async function requestApiJson<T>(
  url: string,
  init?: RequestInit,
): Promise<ApiClientResult<T>> {
  let response: Response;
  try {
    response = init ? await fetch(url, init) : await fetch(url);
  } catch {
    return {
      ok: false,
      status: 0,
      message:
        "We couldn't reach PaySplit. Check your connection and try again.",
    };
  }

  const body = (await response.json().catch(() => null)) as {
    data?: T;
    error?: { message?: string; code?: string };
  } | null;

  if (!response.ok) {
    const apiError = readApiError(body);
    return {
      ok: false,
      status: response.status,
      code: apiError.code,
      fields: apiError.fields,
      message:
        apiError.message ??
        "Something went wrong on our side. Please try again.",
    };
  }

  if (!body || typeof body !== "object" || body.data === undefined) {
    return {
      ok: false,
      status: response.status,
      message: "We got an unexpected response. Please try again.",
    };
  }

  return { ok: true, data: body.data };
}

export function makeIdempotencyKey(prefix = "wallet"): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
