import { maskEmail, maskPhoneE164 } from "@/lib/onboarding/mask";

const URL_PATTERN = /https?:\/\/[^\s"'<>]+/g;
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const E164_PATTERN = /\+\d{8,15}\b/g;
const LONG_DIGIT_PATTERN = /(?<!\d)\d{10,}(?!\d)/g;
const BEARER_PATTERN = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi;
const KEY_VALUE_PATTERN =
  /\b(password|passphrase|secret|token|api[_-]?key|access[_-]?token|refresh[_-]?token|encryption[_-]?key|bvn|nin|account[_-]?number)([ \t]*[:=][ \t]*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi;

/**
 * Mask a bank/beneficiary account number, keeping only the last four digits:
 * `0123456789` → `••••••6789`.
 */
export function maskAccountNumber(value: string | null | undefined): string {
  if (!value) return "••••";
  const digits = value.replace(/\D/g, "");
  if (digits.length === 0) return "••••";
  if (digits.length <= 4) {
    return "•".repeat(Math.max(2, digits.length));
  }
  return `${"•".repeat(Math.max(2, digits.length - 4))}${digits.slice(-4)}`;
}

/**
 * Mask sensitive values that may appear inside free-form text (logs, email
 * bodies, error messages). URLs are preserved verbatim so verification and
 * reset links keep working.
 */
export function maskSensitiveText(text: string): string {
  if (!text) return text;
  const urls: string[] = [];
  let masked = text.replace(URL_PATTERN, (url) => {
    const index = urls.push(url) - 1;
    return `\u0000URL${index}\u0000`;
  });
  masked = masked.replace(EMAIL_PATTERN, (email) => maskEmail(email));
  masked = masked.replace(E164_PATTERN, (phone) =>
    maskPhoneE164(phone) ?? "••••",
  );
  masked = masked.replace(LONG_DIGIT_PATTERN, (digits) =>
    maskAccountNumber(digits),
  );
  masked = masked.replace(BEARER_PATTERN, "$1 [REDACTED]");
  masked = masked.replace(KEY_VALUE_PATTERN, "$1$2[REDACTED]");
  return masked.replace(/\u0000URL(\d+)\u0000/g, (_, index: string) => {
    return urls[Number(index)] ?? "";
  });
}

const SENSITIVE_KEY_PATTERN =
  /(password|passphrase|secret|token|authorization|cookie|api[-_]?key|encryption[-_]?key|bvn|nin|identifier|account[-_]?number|encrypted|otp|selfie)/i;

const MASKABLE_NUMBER_KEY_PATTERN = /(bvn|nin|identifier|account[-_]?number)/i;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}

function redactSensitiveField(key: string, value: unknown): unknown {
  if (typeof value === "string") {
    if (MASKABLE_NUMBER_KEY_PATTERN.test(key) && /^\d{5,}$/.test(value.trim())) {
      return maskAccountNumber(value);
    }
    // Encrypted payloads, tokens and secrets must never be echoed.
    return "[REDACTED]";
  }
  if (value === null || value === undefined) return value;
  if (typeof value === "number" || typeof value === "boolean") {
    // Key name says this is sensitive (e.g. OTP code as number): hide it.
    return "[REDACTED]";
  }
  return "[REDACTED]";
}

/**
 * Recursively redact sensitive values before they are logged or persisted in
 * audit metadata. Returns a JSON-safe value.
 */
export function redactForLog(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (depth > 8) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return maskSensitiveText(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function" || typeof value === "symbol") {
    return "[UNSERIALIZABLE]";
  }
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return {
      name: value.name,
      message: maskSensitiveText(value.message),
      ...(value.stack ? { stack: maskSensitiveText(value.stack) } : {}),
    };
  }
  if (typeof value !== "object") return maskSensitiveText(String(value));
  if (seen.has(value)) return "[CIRCULAR]";
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactForLog(item, depth + 1, seen));
  }
  if (value instanceof Map) {
    return redactForLog(Object.fromEntries(value), depth + 1, seen);
  }
  if (value instanceof Set) {
    return redactForLog(Array.from(value), depth + 1, seen);
  }

  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    output[key] = isSensitiveKey(key)
      ? redactSensitiveField(key, entry)
      : redactForLog(entry, depth + 1, seen);
  }
  return output;
}
