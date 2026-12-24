import { describe, expect, it } from "vitest";
import {
  decryptIdentifier,
  encryptIdentifier,
  lastFour,
} from "@/lib/crypto/encryption";

describe("identifier encryption", () => {
  it("round-trips a BVN/NIN with AES-256-GCM", () => {
    const plaintext = "22222222222";
    const encrypted = encryptIdentifier(plaintext);
    expect(encrypted).not.toContain(plaintext);
    expect(encrypted.split(":")).toHaveLength(3);
    expect(decryptIdentifier(encrypted)).toBe(plaintext);
  });

  it("uses a fresh IV for every encryption", () => {
    const first = encryptIdentifier("70123456789");
    const second = encryptIdentifier("70123456789");
    expect(first).not.toBe(second);
    expect(decryptIdentifier(first)).toBe("70123456789");
    expect(decryptIdentifier(second)).toBe("70123456789");
  });

  it("rejects tampered payloads with a generic error that leaks nothing", () => {
    const encrypted = encryptIdentifier("22222222222");
    const [iv, tag, ciphertext] = encrypted.split(":");
    // Flip a fully-significant character. Changing the final base64url
    // character can only touch padding bits and decode to identical bytes.
    const tamperedTag = `${tag[0] === "A" ? "B" : "A"}${tag.slice(1)}`;
    const tampered = `${iv}:${tamperedTag}:${ciphertext}`;
    expect(() => decryptIdentifier(tampered)).toThrow(
      "Unable to decrypt payload",
    );
    expect(() => decryptIdentifier("not-a-valid-payload")).toThrow(
      "Invalid encrypted payload",
    );
  });

  it("refuses to encrypt an empty value", () => {
    expect(() => encryptIdentifier("")).toThrow("Cannot encrypt an empty value");
  });

  it("returns only the last four characters", () => {
    expect(lastFour("22222222222")).toBe("2222");
    expect(lastFour("AB12")).toBe("AB12");
  });
});
