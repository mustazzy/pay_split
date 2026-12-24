import { APIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { apiError, readJsonBody } from "@/lib/api/http";
import { auth } from "@/lib/auth";
import { fieldErrors, signInSchema } from "@/lib/auth/validation";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { consumeRateLimit } from "@/lib/rate-limit";
import { writeAuditLog } from "@/lib/security/audit";

const SIGN_IN_LIMIT = { limit: 10, windowSeconds: 10 * 60 } as const;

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

function invalidCredentials() {
  return apiError(
    401,
    "INVALID_CREDENTIALS",
    "That email and password don't match. Check them and try again.",
  );
}

export async function POST(request: Request) {
  const parsedBody = await readJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;

  const parsed = signInSchema.safeParse(parsedBody.body);
  if (!parsed.success) {
    return apiError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      fieldErrors(parsed.error),
    );
  }

  const ip = request.headers.get("x-forwarded-for") ?? "unknown";
  const rateLimit = await consumeRateLimit(
    `admin:sign-in:${ip}`,
    SIGN_IN_LIMIT,
  );
  if (!rateLimit.allowed) {
    const limited = apiError(
      429,
      "RATE_LIMITED",
      "Too many sign-in attempts. Wait a moment, then try again.",
    );
    limited.headers.set("Retry-After", String(rateLimit.retryAfterSeconds));
    return limited;
  }

  const db = getDb();
  const userAgent = request.headers.get("user-agent");

  const [account] = await db
    .select({
      id: schema.users.id,
      role: schema.users.role,
      emailVerified: schema.users.emailVerified,
    })
    .from(schema.users)
    .where(eq(schema.users.email, parsed.data.email))
    .limit(1);

  if (
    !account ||
    account.role !== "admin" ||
    !account.emailVerified
  ) {
    await writeAuditLog(db, {
      actorType: "admin",
      actorId: account?.role === "admin" ? account.id : null,
      action: "admin.sign_in_failed",
      entityType: "user",
      entityId: account?.role === "admin" ? account.id : null,
      metadata: {
        reason: !account
          ? "unknown_account"
          : account.role !== "admin"
            ? "not_admin"
            : "email_unverified",
      },
      ip,
      userAgent,
    });
    return invalidCredentials();
  }

  try {
    const result = await auth.api.signInEmail({
      body: {
        email: parsed.data.email,
        password: parsed.data.password,
      },
      headers: request.headers,
      returnHeaders: true,
    });

    const signedInUser = result.response.user as typeof result.response.user & {
      role?: string;
    };
    if (signedInUser.role !== "admin") {
      await auth.api.signOut({ headers: result.headers });
      return invalidCredentials();
    }

    await writeAuditLog(db, {
      actorType: "admin",
      actorId: signedInUser.id,
      action: "admin.signed_in",
      entityType: "user",
      entityId: signedInUser.id,
      ip,
      userAgent,
    });

    const response = NextResponse.json({
      data: {
        user: {
          id: signedInUser.id,
          email: signedInUser.email,
          firstName: signedInUser.firstName,
          lastName: signedInUser.lastName,
          role: "admin",
        },
      },
    });
    for (const cookie of setCookieValues(result.headers)) {
      response.headers.append("set-cookie", cookie);
    }
    return response;
  } catch (error) {
    if (error instanceof APIError) {
      const code = error.body?.code;
      if (code === "EMAIL_NOT_VERIFIED") {
        return apiError(
          403,
          "EMAIL_NOT_VERIFIED",
          "Verify the admin email address before signing in.",
        );
      }
      if (code === "INVALID_EMAIL_OR_PASSWORD" || code === "USER_NOT_FOUND") {
        return invalidCredentials();
      }
      const status =
        error.statusCode && error.statusCode >= 400 && error.statusCode < 600
          ? error.statusCode
          : 400;
      return apiError(
        status,
        code ?? "SIGN_IN_FAILED",
        error.body?.message ?? "We couldn't sign you in. Please try again.",
      );
    }
    throw error;
  }
}
