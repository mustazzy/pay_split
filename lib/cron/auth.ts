import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function secretsMatch(provided: string, expected: string): boolean {
  // Hashing both sides keeps the comparison fixed-length and constant-time.
  return timingSafeEqual(digest(provided), digest(expected));
}

/**
 * Cron endpoints accept `Authorization: Bearer $CRON_SECRET` (Vercel Cron and
 * local curl) or `?secret=$CRON_SECRET` (Vercel Cron query-string fallback).
 * Never log or echo the supplied secret.
 */
export function isAuthorizedCronRequest(request: Request): boolean {
  const url = new URL(request.url);
  const authorization = request.headers.get("authorization");
  const bearer =
    authorization && /^Bearer\s+/i.test(authorization)
      ? authorization.replace(/^Bearer\s+/i, "").trim()
      : "";
  const provided = bearer || url.searchParams.get("secret")?.trim() || "";
  if (!provided) return false;
  return secretsMatch(provided, env.CRON_SECRET);
}
