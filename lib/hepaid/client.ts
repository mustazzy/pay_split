import "server-only";
import { z } from "zod";
import { env } from "@/lib/env";
import { HePaidError } from "./errors";

export type HePaidMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface HePaidRequestOptions {
  method?: HePaidMethod;
  body?: unknown;
  /**
   * Required for every write (POST/PUT/PATCH/DELETE). Callers must reuse the
   * same key when retrying the same operation.
   */
  idempotencyKey?: string;
  timeoutMs?: number;
}

export interface HePaidProduct {
  productId: string;
  productName: string;
  organizationId: string;
  organizationName: string;
  mode: "Test" | "Live";
  keyKind: "Secret" | "Public";
}

export interface HePaidClient {
  isConfigured(): boolean;
  request<T>(path: string, options?: HePaidRequestOptions): Promise<T>;
  /** Verify the configured key and return the product, organization and mode. */
  getProduct(): Promise<HePaidProduct>;
}

export interface HePaidClientConfig {
  baseUrl?: string;
  secretKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_IDEMPOTENCY_KEY_LENGTH = 255;
const WRITE_METHODS = new Set<HePaidMethod>(["POST", "PUT", "PATCH", "DELETE"]);

const envelopeSchema = z.object({
  success: z.boolean(),
  data: z.unknown().optional(),
  error: z
    .object({
      code: z.string().optional(),
      message: z.string().optional(),
      details: z.unknown().optional(),
    })
    .nullable()
    .optional(),
});

const productSchema = z.object({
  productId: z.string().min(1),
  productName: z.string(),
  organizationId: z.string().min(1),
  organizationName: z.string(),
  mode: z.enum(["Test", "Live"]),
  keyKind: z.enum(["Secret", "Public"]),
});

const SAFE_MESSAGES: Record<string, string> = {
  unauthorized: "HePaid rejected the API key.",
  secret_key_required: "This HePaid operation requires a secret key.",
  validation_failed: "HePaid rejected the request fields.",
  idempotency_key_required: "An idempotency key is required for HePaid writes.",
  idempotency_key_reused:
    "This idempotency key was already used for a different request.",
  idempotency_in_progress:
    "A HePaid request with this idempotency key is still in progress.",
  not_found: "HePaid resource not found.",
  duplicate_reference:
    "A HePaid resource with this reference already exists.",
  rate_limited: "HePaid rate limit reached. Retry after the indicated delay.",
  internal_error: "HePaid returned an internal error.",
  gateway_unavailable: "HePaid gateway is unavailable.",
};

function safeProviderCode(value: unknown, status: number): string {
  if (
    typeof value === "string" &&
    /^[a-z][a-z0-9_]{0,63}$/.test(value)
  ) {
    return value;
  }
  return status >= 400 ? "http_error" : "invalid_response";
}

function safeMessageFor(code: string, status: number | null): string {
  const known = SAFE_MESSAGES[code];
  if (known) return known;
  if (code === "http_error" && status !== null) {
    return `HePaid request failed with status ${status}.`;
  }
  if (status !== null) {
    return `HePaid request failed with status ${status}.`;
  }
  return "HePaid request failed.";
}

function isRetryable(code: string, status: number | null): boolean {
  if (
    code === "idempotency_in_progress" ||
    code === "rate_limited" ||
    code === "internal_error" ||
    code === "gateway_unavailable"
  ) {
    return true;
  }
  return status === 408 || status === 429 || (status !== null && status >= 500);
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number.parseInt(value.trim(), 10);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

function validatePath(path: string): void {
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.startsWith("//") ||
    /[\r\n]/.test(path)
  ) {
    throw new HePaidError(
      "invalid_request",
      "Invalid HePaid request path.",
    );
  }
}

function validateIdempotencyKey(key: string | undefined): string {
  if (!key) {
    throw new HePaidError(
      "idempotency_key_required",
      SAFE_MESSAGES.idempotency_key_required,
    );
  }
  if (
    key.length > MAX_IDEMPOTENCY_KEY_LENGTH ||
    /[\r\n]/.test(key)
  ) {
    throw new HePaidError(
      "invalid_idempotency_key",
      "Invalid HePaid idempotency key.",
    );
  }
  return key;
}

/**
 * Server-only HePaid API wrapper. Handles the shared response envelope,
 * bearer authentication, timeouts, write idempotency and safe error mapping.
 * Credentials and raw provider messages are never included in errors or logs.
 */
export function createHePaidClient(
  config: HePaidClientConfig = {},
): HePaidClient {
  const baseUrl = (config.baseUrl ?? "").trim().replace(/\/+$/, "");
  const secretKey = (config.secretKey ?? "").trim();
  const timeoutMs =
    config.timeoutMs !== undefined &&
    Number.isFinite(config.timeoutMs) &&
    config.timeoutMs > 0
      ? config.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  const fetchImpl = config.fetchImpl ?? fetch;

  const isConfigured = () => Boolean(baseUrl && secretKey);

  async function request<T>(
    path: string,
    options: HePaidRequestOptions = {},
  ): Promise<T> {
    if (!isConfigured()) {
      throw new HePaidError("not_configured", "HePaid is not configured.");
    }
    validatePath(path);

    const method = (options.method ?? "GET").toUpperCase() as HePaidMethod;
    if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) {
      throw new HePaidError(
        "invalid_request",
        "Invalid HePaid request method.",
      );
    }

    const isWrite = WRITE_METHODS.has(method);
    const idempotencyKey = isWrite
      ? validateIdempotencyKey(options.idempotencyKey)
      : options.idempotencyKey?.trim() || undefined;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${secretKey}`,
      Accept: "application/json",
    };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (idempotencyKey) {
      headers["Idempotency-Key"] = idempotencyKey;
    }

    let body: string | undefined;
    if (options.body !== undefined) {
      try {
        body = JSON.stringify(options.body);
      } catch {
        throw new HePaidError(
          "invalid_request",
          "HePaid request body is not serializable.",
        );
      }
    }

    const controller = new AbortController();
    const requestTimeoutMs = options.timeoutMs ?? timeoutMs;
    const timer = setTimeout(() => controller.abort(), requestTimeoutMs);

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers,
        body,
        signal: controller.signal,
        cache: "no-store",
      });
    } catch {
      if (controller.signal.aborted) {
        throw new HePaidError("timeout", "HePaid request timed out.", {
          retryable: true,
        });
      }
      throw new HePaidError("network_error", "Could not reach HePaid.", {
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }

    let parsedBody: unknown = null;
    try {
      const text = await response.text();
      parsedBody = text ? JSON.parse(text) : null;
    } catch {
      parsedBody = null;
    }

    const envelope = envelopeSchema.safeParse(parsedBody);
    const retryAfterSeconds = parseRetryAfter(
      response.headers.get("Retry-After"),
    );

    if (!envelope.success) {
      if (!response.ok) {
        const code = "http_error";
        throw new HePaidError(code, safeMessageFor(code, response.status), {
          status: response.status,
          retryable: isRetryable(code, response.status),
          retryAfterSeconds,
        });
      }
      throw new HePaidError(
        "invalid_response",
        "HePaid returned an invalid response.",
      );
    }

    if (!envelope.data.success) {
      const code = safeProviderCode(
        envelope.data.error?.code,
        response.status,
      );
      throw new HePaidError(code, safeMessageFor(code, response.status), {
        status: response.status,
        retryable: isRetryable(code, response.status),
        retryAfterSeconds,
      });
    }

    if (!response.ok || envelope.data.data === undefined) {
      throw new HePaidError(
        "invalid_response",
        "HePaid returned an invalid response.",
        { status: response.ok ? null : response.status },
      );
    }

    return envelope.data.data as T;
  }

  async function getProduct(): Promise<HePaidProduct> {
    const data = await request<unknown>("/product");
    const parsed = productSchema.safeParse(data);
    if (!parsed.success) {
      throw new HePaidError(
        "invalid_response",
        "HePaid returned an invalid response.",
      );
    }
    return parsed.data;
  }

  return { isConfigured, request, getProduct };
}

let cachedClient: HePaidClient | null = null;

/** Shared client configured from validated server environment variables. */
export function getHePaidClient(): HePaidClient {
  if (!cachedClient) {
    cachedClient = createHePaidClient({
      baseUrl: env.HEPAID_API_BASE_URL,
      secretKey: env.HEPAID_SECRET_KEY,
    });
  }
  return cachedClient;
}
