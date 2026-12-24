import { createHash, createHmac, timingSafeEqual } from "node:crypto";

function safeEqualHex(got: string, expected: string): boolean {
  if (got.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(got, "utf8"), Buffer.from(expected, "utf8"));
  } catch {
    return false;
  }
}

export interface DojahSignatureConfig {
  apiKey?: string;
  webhookSecret?: string;
}

/**
 * Verify a Dojah webhook delivery.
 *
 * - `x-dojah-signature-v2` is SHA-256(secret key) (no payload).
 * - `x-dojah-signature` is HMAC-SHA256(raw body, webhook secret).
 *
 * Accept a delivery when at least one configured signature header verifies.
 * Missing configuration or missing headers fail closed.
 */
export function verifyDojahWebhookSignature(
  rawBody: string,
  headers: Headers,
  config: DojahSignatureConfig,
): boolean {
  const v2 = headers.get("x-dojah-signature-v2")?.trim();
  if (v2 && config.apiKey) {
    const expected = createHash("sha256").update(config.apiKey).digest("hex");
    if (safeEqualHex(v2, expected)) return true;
  }

  const signature = headers.get("x-dojah-signature")?.trim();
  if (signature && config.webhookSecret) {
    const expected = createHmac("sha256", config.webhookSecret)
      .update(rawBody)
      .digest("hex");
    if (safeEqualHex(signature, expected)) return true;
  }

  return false;
}

export function hmacSignature(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

export function v2Signature(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}
