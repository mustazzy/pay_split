import { describe, expect, it } from "vitest";
import { getSandboxTestIdentifiers } from "@/lib/kyc/config";

describe("sandbox KYC test identifiers", () => {
  it("returns Dojah sandbox test values only for the sandbox host", () => {
    expect(
      getSandboxTestIdentifiers("dojah", "https://sandbox.dojah.io"),
    ).toEqual({ bvn: "22222222222", nin: "70123456789" });
    expect(
      getSandboxTestIdentifiers("dojah", "https://sandbox.dojah.io/"),
    ).toEqual({ bvn: "22222222222", nin: "70123456789" });
  });

  it("never exposes test values for live, stub or invalid configurations", () => {
    expect(getSandboxTestIdentifiers("dojah", "https://api.dojah.io")).toBeNull();
    expect(
      getSandboxTestIdentifiers("stub", "https://sandbox.dojah.io"),
    ).toBeNull();
    expect(getSandboxTestIdentifiers("dojah", "not-a-url")).toBeNull();
    expect(
      getSandboxTestIdentifiers("dojah", "https://sandbox.dojah.io.evil.test"),
    ).toBeNull();
  });
});
