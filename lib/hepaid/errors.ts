import "server-only";

export interface HePaidErrorOptions {
  status?: number | null;
  retryable?: boolean;
  retryAfterSeconds?: number | null;
}

/**
 * Safe error surfaced by the HePaid client. Messages are generated locally and
 * never include the API key, request body, provider response body or headers.
 */
export class HePaidError extends Error {
  readonly code: string;
  readonly status: number | null;
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | null;

  constructor(code: string, message: string, options: HePaidErrorOptions = {}) {
    super(message);
    this.name = "HePaidError";
    this.code = code;
    this.status = options.status ?? null;
    this.retryable = options.retryable ?? false;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
  }
}
