import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

export const HEPAID_WEBHOOK_TOLERANCE_SECONDS = 300;

export interface VerifyHePaidWebhookOptions {
  /** Current Unix time in seconds. Defaults to the system clock. */
  nowSeconds?: number;
  /** Maximum accepted clock skew in seconds. Defaults to 300 (5 minutes). */
  toleranceSeconds?: number;
}

function parseSignatureHeader(header: string): {
  timestamp: number;
  signature: string;
} | null {
  const parts = header.split(",");
  let timestamp: string | null = null;
  let signature: string | null = null;

  for (const part of parts) {
    const separator = part.indexOf("=");
    if (separator === -1) return null;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key === "t") {
      if (timestamp !== null) return null;
      timestamp = value;
    } else if (key === "v1") {
      if (signature !== null) return null;
      signature = value;
    }
  }

  if (!timestamp || !signature) return null;
  if (!/^\d{1,15}$/.test(timestamp)) return null;
  if (!/^[0-9a-fA-F]{64}$/.test(signature)) return null;
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds)) return null;
  return { timestamp: seconds, signature: signature.toLowerCase() };
}

/**
 * Verify a HePaid webhook delivery against its raw request body.
 *
 * HePaid sends `HePaid-Signature: t=<unix seconds>,v1=<hex>` where `v1` is
 * HMAC-SHA256(secret, "{t}.{raw body}"). The body must be verified as raw
 * bytes before parsing JSON, and old timestamps are rejected to limit replay.
 */
export function verifyHePaidWebhookSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | null,
  secret: string,
  options: VerifyHePaidWebhookOptions = {},
): boolean {
  if (!secret || !signatureHeader) return false;
  const parsed = parseSignatureHeader(signatureHeader.trim());
  if (!parsed) return false;

  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const toleranceSeconds =
    options.toleranceSeconds ?? HEPAID_WEBHOOK_TOLERANCE_SECONDS;
  if (
    !Number.isFinite(nowSeconds) ||
    !Number.isFinite(toleranceSeconds) ||
    toleranceSeconds < 0
  ) {
    return false;
  }
  if (Math.abs(nowSeconds - parsed.timestamp) > toleranceSeconds) {
    return false;
  }

  const expected = createHmac("sha256", secret)
    .update(`${parsed.timestamp}.`)
    .update(rawBody)
    .digest("hex");

  const gotBuffer = Buffer.from(parsed.signature, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  if (gotBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(gotBuffer, expectedBuffer);
}
