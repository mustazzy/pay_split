import { APIError } from "better-auth/api";
import { NextResponse } from "next/server";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { auth } from "@/lib/auth";
import { requireUser } from "@/lib/auth/guards";
import { changePasswordSchema, fieldErrors } from "@/lib/auth/validation";
import { getDb } from "@/lib/db";
import { consumeRateLimit } from "@/lib/rate-limit";
import { writeAuditLog } from "@/lib/security/audit";

const PASSWORD_CHANGE_LIMIT = { limit: 5, windowSeconds: 60 } as const;

function setCookieValues(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & {
    getSetCookie?: () => string[];
  };
  if (typeof withGetSetCookie.getSetCookie === "function") {
    return withGetSetCookie.getSetCookie();
  }
  const combined = headers.get("set-cookie");
  return combined ? [combined] : [];
}

function betterAuthErrorResponse(error: APIError): NextResponse {
  const code = error.body?.code ?? "PASSWORD_CHANGE_FAILED";
  if (code === "INVALID_PASSWORD") {
    return apiError(
      400,
      "INVALID_PASSWORD",
      "Current password is incorrect.",
      { currentPassword: "Current password is incorrect" },
    );
  }
  if (code === "CREDENTIAL_ACCOUNT_NOT_FOUND") {
    return apiError(
      400,
      code,
      "No password is set for this account.",
    );
  }
  if (code === "PASSWORD_TOO_SHORT") {
    return apiError(
      400,
      code,
      "Password is too short.",
      { newPassword: "Password must be at least 8 characters" },
    );
  }
  if (code === "PASSWORD_TOO_LONG") {
    return apiError(
      400,
      code,
      "Password is too long.",
      { newPassword: "Password is too long" },
    );
  }
  const status =
    error.statusCode && error.statusCode >= 400 && error.statusCode < 600
      ? error.statusCode
      : 400;
  return apiError(
    status,
    code,
    error.body?.message ?? "We couldn't change your password. Please try again.",
  );
}

export async function POST(request: Request) {
  try {
    const session = await requireUser(request);
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = changePasswordSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const rateLimit = await consumeRateLimit(
      `profile:password:${session.user.id}`,
      PASSWORD_CHANGE_LIMIT,
    );
    if (!rateLimit.allowed) {
      const rateLimited = apiError(
        429,
        "RATE_LIMITED",
        "Too many password attempts. Please wait a moment and try again.",
      );
      rateLimited.headers.set(
        "Retry-After",
        String(rateLimit.retryAfterSeconds),
      );
      return rateLimited;
    }

    let responseHeaders: Headers;
    try {
      const result = await auth.api.changePassword({
        body: {
          currentPassword: parsed.data.currentPassword,
          newPassword: parsed.data.newPassword,
          revokeOtherSessions: parsed.data.revokeOtherSessions,
        },
        headers: request.headers,
        returnHeaders: true,
      });
      responseHeaders = result.headers;
    } catch (error) {
      if (error instanceof APIError) {
        return betterAuthErrorResponse(error);
      }
      throw error;
    }

    await writeAuditLog(getDb(), {
      actorType: "user",
      actorId: session.user.id,
      action: "profile.password_changed",
      entityType: "user",
      entityId: session.user.id,
      metadata: {
        otherSessionsRevoked: parsed.data.revokeOtherSessions,
      },
      ip: request.headers.get("x-forwarded-for"),
      userAgent: request.headers.get("user-agent"),
    });

    const response = NextResponse.json({
      data: {
        changed: true,
        otherSessionsRevoked: parsed.data.revokeOtherSessions,
      },
    });
    for (const cookie of setCookieValues(responseHeaders)) {
      response.headers.append("set-cookie", cookie);
    }
    return response;
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
