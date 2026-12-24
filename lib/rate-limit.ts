import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";

export interface RateLimitOptions {
  /** Maximum requests allowed inside the window. */
  limit: number;
  /** Window length in seconds. */
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Fixed-window rate limiter backed by the shared `rate_limits` table.
 * Keys are scoped per user/action so one feature cannot starve another.
 */
export async function consumeRateLimit(
  key: string,
  options: RateLimitOptions,
): Promise<RateLimitResult> {
  const now = Date.now();
  const cutoff = now - options.windowSeconds * 1000;
  const id = crypto.randomUUID();
  const rows = await getDb().execute(sql`
    insert into rate_limits (id, key, count, last_request)
    values (${id}, ${key}, 1, ${now})
    on conflict (key) do update set
      count = case
        when rate_limits.last_request <= ${cutoff} then 1
        else rate_limits.count + 1
      end,
      last_request = case
        when rate_limits.last_request <= ${cutoff} then ${now}
        else rate_limits.last_request
      end,
      id = case
        when rate_limits.last_request <= ${cutoff} then ${id}
        else rate_limits.id
      end
    returning count, last_request
  `);

  const row = (Array.isArray(rows) ? rows[0] : undefined) as
    | { count?: number | string; last_request?: number | string }
    | undefined;
  const count = Number(row?.count ?? 1);
  const lastRequest = Number(row?.last_request ?? now);
  const allowed = count <= options.limit;
  const windowEndsAt = lastRequest + options.windowSeconds * 1000;
  const retryAfterSeconds = allowed
    ? 0
    : Math.max(1, Math.ceil((windowEndsAt - now) / 1000));

  return {
    allowed,
    remaining: Math.max(0, options.limit - count),
    retryAfterSeconds,
  };
}
