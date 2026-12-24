import { describe, expect, it } from "vitest";
import { sanitizeNextPath } from "@/lib/auth/validation";

describe("sanitizeNextPath", () => {
  it("keeps same-origin relative paths with query and hash", () => {
    expect(sanitizeNextPath("/onboarding/profile")).toBe("/onboarding/profile");
    expect(sanitizeNextPath(" /dashboard?tab=rules#top ")).toBe(
      "/dashboard?tab=rules#top",
    );
    expect(sanitizeNextPath("/")).toBe("/");
  });

  it("falls back for absolute, protocol-relative and malformed targets", () => {
    for (const value of [
      "https://evil.example",
      "http://evil.example/dashboard",
      "//evil.example/path",
      "/\\evil.example",
      "javascript:alert(1)",
      "dashboard",
      "",
      "   ",
      null,
      undefined,
      42,
      "/dashboard\nSet-Cookie: x=1",
    ]) {
      expect(sanitizeNextPath(value)).toBe("/dashboard");
    }
  });

  it("falls back for API routes and oversized values", () => {
    expect(sanitizeNextPath("/api/v1/profile")).toBe("/dashboard");
    expect(sanitizeNextPath("/api")).toBe("/dashboard");
    expect(sanitizeNextPath(`/${"a".repeat(600)}`)).toBe("/dashboard");
  });

  it("honours a custom fallback", () => {
    expect(sanitizeNextPath("https://evil.example", "/sign-in")).toBe(
      "/sign-in",
    );
  });
});
