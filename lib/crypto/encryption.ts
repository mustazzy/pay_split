import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "@/lib/env";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

function getKey(): Buffer {
  const raw = env.ENCRYPTION_KEY;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, "hex");
  }
  const decoded = Buffer.from(raw, "base64");
  if (decoded.length !== 32) {
    // Never echo the key value.
    throw new Error("Invalid ENCRYPTION_KEY length");
  }
  return decoded;
}

function additionalData(context?: string): Buffer | undefined {
  if (context === undefined) return undefined;
  if (typeof context !== "string" || context.length === 0) {
    throw new Error("Encryption context must be a non-empty string");
  }
  // Bind ciphertexts to their field/purpose so a payload cannot be moved
  // between sensitive columns and still decrypt.
  return Buffer.from(`paysplit:sensitive:${context}`, "utf8");
}

/**
 * Encrypt a sensitive value with AES-256-GCM.
 * Output format: `iv:tag:ciphertext` (base64url components).
 *
 * Passing a `context` binds the ciphertext to that purpose via authenticated
 * additional data; decrypting with a different context fails.
 */
export function encryptSensitive(plaintext: string, context?: string): string {
  if (typeof plaintext !== "string" || plaintext.length === 0) {
    throw new Error("Cannot encrypt an empty value");
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, getKey(), iv);
  const aad = additionalData(context);
  if (aad) cipher.setAAD(aad);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":");
}

/**
 * Decrypt a value produced by {@link encryptSensitive}. Throws a generic
 * error when the payload is malformed, tampered with, or bound to a
 * different context — never includes ciphertext or key material.
 */
export function decryptSensitive(payload: string, context?: string): string {
  if (typeof payload !== "string") {
    throw new Error("Invalid encrypted payload");
  }
  const parts = payload.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted payload");
  }
  const [ivPart, tagPart, ciphertextPart] = parts;
  try {
    const iv = Buffer.from(ivPart, "base64url");
    const tag = Buffer.from(tagPart, "base64url");
    const ciphertext = Buffer.from(ciphertextPart, "base64url");
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      throw new Error("Invalid encrypted payload");
    }
    const decipher = createDecipheriv(ALGORITHM, getKey(), iv);
    const aad = additionalData(context);
    if (aad) decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error("Unable to decrypt payload");
  }
}

/** Backwards-compatible alias used for BVN/NIN identity identifiers. */
export function encryptIdentifier(plaintext: string): string {
  return encryptSensitive(plaintext);
}

/** Backwards-compatible alias used for BVN/NIN identity identifiers. */
export function decryptIdentifier(payload: string): string {
  return decryptSensitive(payload);
}

/** Last four characters of a normalised identifier, safe for display. */
export function lastFour(value: string): string {
  return value.slice(-4);
}
