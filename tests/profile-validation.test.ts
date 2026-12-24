import { describe, expect, it } from "vitest";
import {
  SUPPORTED_COUNTRIES,
  getCountry,
  validatePhoneForCountry,
} from "@/lib/profile/countries";
import { profileUpdateSchema } from "@/lib/profile/validation";

describe("supported countries", () => {
  it("lists the launch markets with Nigeria first and unique codes", () => {
    expect(SUPPORTED_COUNTRIES.map((country) => country.code)).toEqual([
      "NG",
      "GH",
      "KE",
      "ZA",
      "GB",
      "US",
    ]);
    expect(new Set(SUPPORTED_COUNTRIES.map((c) => c.code)).size).toBe(
      SUPPORTED_COUNTRIES.length,
    );
    expect(SUPPORTED_COUNTRIES[0]).toMatchObject({
      name: "Nigeria",
      dialCode: "+234",
      currency: "NGN",
      kycPath: "nigeria",
    });
  });

  it("looks up countries case-insensitively and rejects unknown codes", () => {
    expect(getCountry("ng")?.name).toBe("Nigeria");
    expect(getCountry(" GH ")?.name).toBe("Ghana");
    expect(getCountry("XX")).toBeUndefined();
    expect(getCountry(null)).toBeUndefined();
  });

  it("has a valid example phone number for every supported country", () => {
    for (const country of SUPPORTED_COUNTRIES) {
      const result = validatePhoneForCountry(country.code, country.example);
      expect(result.ok, `${country.code} example should be valid`).toBe(true);
      if (result.ok) {
        expect(result.phoneE164.startsWith(country.dialCode)).toBe(true);
      }
    }
  });
});

describe("validatePhoneForCountry", () => {
  it.each([
    ["NG", "0801 234 5678", "+2348012345678"],
    ["GH", "024 123 4567", "+233241234567"],
    ["KE", "0712 345 678", "+254712345678"],
    ["ZA", "082 123 4567", "+27821234567"],
    ["GB", "020 7946 0958", "+442079460958"],
    ["US", "202 555 0123", "+12025550123"],
  ])("normalises a valid %s number to E.164", (country, input, expected) => {
    const result = validatePhoneForCountry(country, input);
    expect(result).toEqual({ ok: true, phoneE164: expected });
  });

  it("accepts the E.164 form when its calling code matches the country", () => {
    expect(validatePhoneForCountry("NG", "+2348012345678")).toEqual({
      ok: true,
      phoneE164: "+2348012345678",
    });
    expect(validatePhoneForCountry("US", "+12025550123")).toEqual({
      ok: true,
      phoneE164: "+12025550123",
    });
  });

  it("rejects a number that is invalid for the selected country", () => {
    const short = validatePhoneForCountry("NG", "12345");
    expect(short.ok).toBe(false);
    if (!short.ok) {
      expect(short.error).toContain("valid Nigeria phone number");
      expect(short.error).toContain("0801 234 5678");
    }

    const letters = validatePhoneForCountry("NG", "not-a-phone");
    expect(letters.ok).toBe(false);
    if (!letters.ok) {
      expect(letters.error).toContain("valid Nigeria phone number");
    }
  });

  it("rejects a foreign number submitted under another country", () => {
    // UK mobile entered while Nigeria is selected.
    const result = validatePhoneForCountry("NG", "+447911123456");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("valid Nigeria phone number");
    }

    // A valid Nigerian number fails under the UK plan.
    const uk = validatePhoneForCountry("GB", "08012345678");
    expect(uk.ok).toBe(false);
  });

  it("reports empty, missing-country and unsupported-country cases", () => {
    expect(validatePhoneForCountry("NG", "   ")).toEqual({
      ok: false,
      error: "Phone number is required",
    });
    expect(validatePhoneForCountry("", "08012345678")).toEqual({
      ok: false,
      error: "Select your country first.",
    });
    expect(validatePhoneForCountry("XX", "08012345678")).toEqual({
      ok: false,
      error: "Select your country first.",
    });
  });
});

describe("profileUpdateSchema", () => {
  it("accepts and normalises a valid profile payload", () => {
    const parsed = profileUpdateSchema.safeParse({
      countryCode: "ng",
      phone: " 08012345678 ",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({
        countryCode: "NG",
        phone: "08012345678",
      });
    }
  });

  it("requires both country and phone", () => {
    const parsed = profileUpdateSchema.safeParse({});
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const fields = Object.fromEntries(
        parsed.error.issues.map((issue) => [
          String(issue.path[0]),
          issue.message,
        ]),
      );
      expect(fields.countryCode).toBe("Select your country");
      expect(fields.phone).toBe("Phone number is required");
    }
  });

  it("rejects unsupported countries and invalid phone numbers", () => {
    const country = profileUpdateSchema.safeParse({
      countryCode: "XX",
      phone: "08012345678",
    });
    expect(country.success).toBe(false);

    const phone = profileUpdateSchema.safeParse({
      countryCode: "NG",
      phone: "12345",
    });
    expect(phone.success).toBe(false);
    if (!phone.success) {
      expect(phone.error.issues[0].path).toEqual(["phone"]);
      expect(phone.error.issues[0].message).toContain(
        "valid Nigeria phone number",
      );
    }

    const tooLong = profileUpdateSchema.safeParse({
      countryCode: "NG",
      phone: "0".repeat(33),
    });
    expect(tooLong.success).toBe(false);
    if (!tooLong.success) {
      expect(tooLong.error.issues[0].message).toBe("Phone number is too long");
    }
  });
});
