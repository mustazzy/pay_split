import { maskSensitiveText, redactForLog } from "./masking";

type LogMethod = "debug" | "info" | "warn" | "error" | "log";

function write(level: LogMethod, args: unknown[]): void {
  const sanitized = args.map((arg) => redactForLog(arg));
  console[level](...sanitized);
}

/**
 * Application logging helpers. Every argument is passed through the
 * redaction layer so raw BVN/NIN, account numbers, tokens, passwords and
 * fetched ciphertext never reach stdout/stderr.
 */
export function logDebug(...args: unknown[]): void {
  write("debug", args);
}

export function logInfo(...args: unknown[]): void {
  write("info", args);
}

export function logWarn(...args: unknown[]): void {
  write("warn", args);
}

export function logError(...args: unknown[]): void {
  write("error", args);
}

export { maskSensitiveText, redactForLog };
