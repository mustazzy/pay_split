import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { apiError, readJsonBody } from "@/lib/api/http";
import { auth } from "@/lib/auth";
import { fieldErrors, forgotPasswordSchema } from "@/lib/auth/validation";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { env } from "@/lib/env";
import { consumeRateLimit } from "@/lib/rate-limit";
import { writeAuditLog } from "@/lib/security/audit";

const FORGOT_PASSWORD_LIMIT = { limit: 3, windowSeconds: 60 } as const;

/**
 * Starts the admin password reset email flow. Always responds with the same
 * generic body so the endpoint cannot be used to enumerate admin accounts.
 */
export async function POST(request: Request) {
  const parsedBody = await readJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;

  const parsed = forgotPasswordSchema.safeParse(parsedBody.body);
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
    `admin:forgot-password:${ip}`,
    FORGOT_PASSWORD_LIMIT,
  );
  if (!rateLimit.allowed) {
    const limited = apiError(
      429,
      "RATE_LIMITED",
      "Too many reset requests. Wait a moment, then try again.",
    );
    limited.headers.set("Retry-After", String(rateLimit.retryAfterSeconds));
    return limited;
  }

  const db = getDb();
  const [admin] = await db
    .select({ id: schema.users.id, role: schema.users.role })
    .from(schema.users)
    .where(eq(schema.users.email, parsed.data.email))
    .limit(1);

  if (admin?.role === "admin") {
    const redirectTo = new URL("/admin/reset-password", env.APP_URL).toString();
    await auth.api.requestPasswordReset({
      body: { email: parsed.data.email, redirectTo },
      headers: request.headers,
    });
    await writeAuditLog(db, {
      actorType: "admin",
      actorId: admin.id,
      action: "admin.password_reset_requested",
      entityType: "user",
      entityId: admin.id,
      ip,
      userAgent: request.headers.get("user-agent"),
    });
  }

  return NextResponse.json({ data: { sent: true } });
}
