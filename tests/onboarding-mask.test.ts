import { describe, expect, it } from "vitest";
import {
  maskEmail,
  maskIdentifierLabel,
  maskPhoneE164,
} from "@/lib/onboarding/mask";

describe("maskEmail", () => {
  it("keeps a short prefix and the domain while hiding the local part", () => {
    expect(maskEmail("ada.lovelace@example.com")).toBe(
      `ad${"•".repeat(10)}@example.com`,
    );
    expect(maskEmail("abcd@example.com")).toBe("ab••@example.com");
    expect(maskEmail("grace@example.test")).toBe(
      `gr${"•".repeat(3)}@example.test`,
    );
  });

  it("never reveals the full local part for short addresses", () => {
    expect(maskEmail("a@x.com")).toBe("a••@x.com");
    expect(maskEmail("ab@x.com")).toBe("a••@x.com");
    expect(maskEmail("abc@x.com")).toBe("a••@x.com");
    expect(maskEmail("abcd@x.com")).toBe("ab••@x.com");
  });

  it("returns a neutral mask for malformed addresses", () => {
    for (const value of ["", "not-an-email", "@example.com", "ada@"]) {
      expect(maskEmail(value)).toBe("•••");
    }
  });
});

describe("maskPhoneE164", () => {
  it("keeps the calling code plus first and last two national digits", () => {
    expect(maskPhoneE164("+2348012345678")).toBe("+234 80••••••78");
    expect(maskPhoneE164("+233241234567")).toBe("+233 24•••••67");
    expect(maskPhoneE164("+254712345678")).toBe("+254 71•••••78");
    expect(maskPhoneE164("+442079460958")).toBe("+44 20••••••58");
    expect(maskPhoneE164("+12025550123")).toBe("+1 20••••••23");
  });

  it("never includes the full national number in the masked output", () => {
    const inputs: Array<[string, string]> = [
      ["+2348012345678", "8012345678"],
      ["+233241234567", "241234567"],
      ["+254712345678", "712345678"],
      ["+442079460958", "2079460958"],
      ["+12025550123", "2025550123"],
    ];
    for (const [input, national] of inputs) {
      const masked = maskPhoneE164(input);
      expect(masked).toBeTruthy();
      expect(masked).not.toContain(national);
      expect(masked).toContain("•");
    }
  });

  it("handles missing, short and malformed values safely", () => {
    expect(maskPhoneE164(null)).toBeNull();
    expect(maskPhoneE164(undefined)).toBeNull();
    expect(maskPhoneE164("")).toBeNull();
    expect(maskPhoneE164("abc")).toBe("••••");
    expect(maskPhoneE164("+1234")).toBe("•••");
    expect(maskPhoneE164("+123456")).toBe("+1 23••56");
  });
});

describe("maskIdentifierLabel", () => {
  it("shows the ID type and last four digits only", () => {
    expect(maskIdentifierLabel("bvn", "12345678901")).toBe("BVN •••• 8901");
    expect(maskIdentifierLabel("nin", "12345678901")).toBe("NIN •••• 8901");
    expect(maskIdentifierLabel("international", "AB12")).toBe("ID •••• ••12");
  });

  it("does not leak the full identifier", () => {
    expect(maskIdentifierLabel("bvn", "12345678901")).not.toContain(
      "12345678901",
    );
    expect(maskIdentifierLabel("nin", "99887766554")).not.toContain(
      "99887766554",
    );
  });

  it("pads missing digits with bullets", () => {
    expect(maskIdentifierLabel("bvn", "")).toBe("BVN •••• ••••");
    expect(maskIdentifierLabel("nin", "12")).toBe("NIN •••• ••12");
    expect(maskIdentifierLabel("bvn", "12ab34")).toBe("BVN •••• 1234");
  });
});
