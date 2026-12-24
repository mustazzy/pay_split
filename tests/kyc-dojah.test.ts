import { describe, expect, it } from "vitest";
import { createDojahProvider } from "@/lib/kyc/dojah";
import { KycProviderError } from "@/lib/kyc/provider-types";
import {
  hmacSignature,
  v2Signature,
} from "@/lib/kyc/webhook-signature";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

function makeProvider(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const calls: RecordedCall[] = [];
  const provider = createDojahProvider({
    baseUrl: "https://sandbox.dojah.io/",
    apiKey: "dojah-secret-key",
    appId: "dojah-app-id",
    webhookSecret: "dojah-webhook-secret",
    fetchImpl: async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({ url, init });
      return handler(url, init);
    },
  });
  return { provider, calls };
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  return (init?.headers ?? {}) as Record<string, string>;
}

describe("Dojah provider adapter", () => {
  it("requires base URL, API key and App ID to be configured", async () => {
    const provider = createDojahProvider({ baseUrl: "https://sandbox.dojah.io" });
    expect(provider.isConfigured()).toBe(false);
    await expect(
      provider.verifyIdentity({
        countryCode: "NG",
        idType: "bvn",
        identifier: "22222222222",
        firstName: "Ada",
        lastName: "Lovelace",
      }),
    ).rejects.toBeInstanceOf(KycProviderError);
  });

  it("sends raw Authorization + AppId headers and looks up BVN/NIN", async () => {
    const { provider, calls } = makeProvider((url) => {
      if (url.includes("/api/v1/kyc/bvn")) {
        return jsonResponse({
          entity: { bvn: { value: "2*****22222", status: true } },
        });
      }
      return jsonResponse({ entity: { first_name: "John" } });
    });

    const bvn = await provider.verifyIdentity({
      countryCode: "NG",
      idType: "bvn",
      identifier: "22222222222",
      firstName: "Ada",
      lastName: "Lovelace",
    });
    expect(provider.requiresVerificationCode).toBe(false);
    expect(bvn).toEqual({ outcome: "matched" });
    expect(calls[0].url).toBe(
      "https://sandbox.dojah.io/api/v1/kyc/bvn?bvn=22222222222",
    );
    expect(calls[0].init?.method).toBe("GET");
    expect(headersOf(calls[0].init)).toMatchObject({
      Authorization: "dojah-secret-key",
      AppId: "dojah-app-id",
    });
    expect(JSON.stringify(calls[0].init?.headers)).not.toContain("Bearer");

    const nin = await provider.verifyIdentity({
      countryCode: "NG",
      idType: "nin",
      identifier: "70123456789",
      firstName: "Ada",
      lastName: "Lovelace",
    });
    expect(nin).toEqual({ outcome: "matched" });
    expect(calls[1].url).toBe(
      "https://sandbox.dojah.io/api/v1/kyc/nin?nin=70123456789",
    );
  });

  it("maps identity not found, mismatch, provider failures and international review", async () => {
    const notFound = makeProvider(() => jsonResponse({ error: "not found" }, 404));
    await expect(
      notFound.provider.verifyIdentity({
        countryCode: "NG",
        idType: "bvn",
        identifier: "00000000000",
        firstName: "Ada",
        lastName: "Lovelace",
      }),
    ).resolves.toEqual({ outcome: "not_found", reason: "identifier_not_found" });

    const badRequest = makeProvider(() => jsonResponse({ error: "bad" }, 400));
    await expect(
      badRequest.provider.verifyIdentity({
        countryCode: "NG",
        idType: "bvn",
        identifier: "00000000000",
        firstName: "Ada",
        lastName: "Lovelace",
      }),
    ).resolves.toMatchObject({ outcome: "not_found" });

    const mismatch = makeProvider(() =>
      jsonResponse({ entity: { bvn: { status: false } } }),
    );
    await expect(
      mismatch.provider.verifyIdentity({
        countryCode: "NG",
        idType: "bvn",
        identifier: "11111111111",
        firstName: "Ada",
        lastName: "Lovelace",
      }),
    ).resolves.toEqual({ outcome: "mismatch", reason: "identity_mismatch" });

    const failing = makeProvider(() => jsonResponse({ secret: "leak" }, 500));
    await expect(
      failing.provider.verifyIdentity({
        countryCode: "NG",
        idType: "nin",
        identifier: "70123456789",
        firstName: "Ada",
        lastName: "Lovelace",
      }),
    ).rejects.toMatchObject({ code: "dojah_status_500" });

    const network = makeProvider(() => {
      throw new Error("network down");
    });
    await expect(
      network.provider.verifyIdentity({
        countryCode: "NG",
        idType: "nin",
        identifier: "70123456789",
        firstName: "Ada",
        lastName: "Lovelace",
      }),
    ).rejects.toMatchObject({ code: "network_error" });

    const international = makeProvider(() => {
      throw new Error("should not be called");
    });
    await expect(
      international.provider.verifyIdentity({
        countryCode: "GB",
        idType: "international",
        identifier: "AB12",
        firstName: "Ada",
        lastName: "Lovelace",
      }),
    ).resolves.toEqual({ outcome: "manual_review", reason: "manual_review" });
    expect(international.calls).toHaveLength(0);
  });

  it("sends and validates OTP codes through Dojah messaging", async () => {
    const { provider, calls } = makeProvider((url) => {
      if (url.endsWith("/api/v1/messaging/otp")) {
        return jsonResponse({
          entity: { reference_id: "otp-ref-1", status: "SMS sent successfully" },
        });
      }
      if (url.includes("/api/v1/messaging/otp/validate")) {
        const parsed = new URL(url);
        const valid = parsed.searchParams.get("code") === "1234";
        return jsonResponse({ entity: { valid } });
      }
      return jsonResponse({}, 500);
    });

    const before = Date.now();
    const sent = await provider.sendCode({
      destination: "+2348012345678",
      reference: "local-ref",
    });
    const after = Date.now();
    expect(sent.reference).toBe("otp-ref-1");
    expect(sent.expiresAt.getTime()).toBeGreaterThanOrEqual(
      before + 10 * 60 * 1000,
    );
    expect(sent.expiresAt.getTime()).toBeLessThanOrEqual(
      after + 10 * 60 * 1000,
    );
    expect(calls[0].url).toBe("https://sandbox.dojah.io/api/v1/messaging/otp");
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      sender_id: "Dojah",
      destination: "2348012345678",
      channel: "sms",
      length: 6,
      expiry: 10,
    });

    await expect(
      provider.verifyCode({ code: "1234", reference: "otp-ref-1" }),
    ).resolves.toEqual({ valid: true });
    expect(calls[1].url).toBe(
      "https://sandbox.dojah.io/api/v1/messaging/otp/validate?code=1234&reference_id=otp-ref-1",
    );
    await expect(
      provider.verifyCode({ code: "9999", reference: "otp-ref-1" }),
    ).resolves.toEqual({ valid: false });
  });

  it("maps OTP validation and send failures without leaking secrets", async () => {
    const expired = makeProvider(() => jsonResponse({ error: "unknown" }, 422));
    await expect(
      expired.provider.verifyCode({ code: "1234", reference: "gone" }),
    ).resolves.toEqual({ valid: false, expired: true });

    const invalid = makeProvider(() => jsonResponse({ error: "bad" }, 400));
    await expect(
      invalid.provider.verifyCode({ code: "12", reference: "ref" }),
    ).resolves.toEqual({ valid: false });

    const missingRef = makeProvider(() => jsonResponse({ entity: {} }));
    await expect(
      missingRef.provider.sendCode({
        destination: "+2348012345678",
        reference: "local-ref",
      }),
    ).rejects.toMatchObject({ code: "dojah_missing_otp_reference" });

    const failing = makeProvider(() => jsonResponse({}, 500));
    await expect(
      failing.provider.sendCode({
        destination: "+2348012345678",
        reference: "local-ref",
      }),
    ).rejects.toMatchObject({ code: "dojah_status_500" });
  });

  it("runs liveness then selfie verification and maps approved/rejected/failed outcomes", async () => {
    const approved = makeProvider((url) => {
      if (url.endsWith("/api/v1/ml/liveness")) {
        return jsonResponse({
          entity: { liveness: { liveness_check: true } },
        });
      }
      if (url.endsWith("/api/v1/kyc/bvn/verify")) {
        return jsonResponse({
          entity: {
            selfie_verification: { confidence_value: 99.1, match: true },
          },
        });
      }
      return jsonResponse({}, 500);
    });
    const result = await approved.provider.verifyLiveness({
      countryCode: "NG",
      idType: "bvn",
      identifier: "22222222222",
      selfieImage: "base64selfie",
      reference: "local-ref",
    });
    expect(result).toEqual({
      status: "approved",
      livenessPassed: true,
      identityMatched: true,
    });
    expect(approved.calls[0].url).toBe(
      "https://sandbox.dojah.io/api/v1/ml/liveness",
    );
    expect(JSON.parse(String(approved.calls[0].init?.body))).toEqual({
      image: "base64selfie",
    });
    expect(approved.calls[1].url).toBe(
      "https://sandbox.dojah.io/api/v1/kyc/bvn/verify",
    );
    expect(JSON.parse(String(approved.calls[1].init?.body))).toEqual({
      bvn: "22222222222",
      selfie_image: "base64selfie",
      threshold: 90,
    });

    const nin = makeProvider((url) => {
      if (url.endsWith("/api/v1/ml/liveness")) {
        return jsonResponse({ entity: { liveness: { liveness_check: true } } });
      }
      return jsonResponse({
        entity: { selfie_verification: { match: false } },
      });
    });
    const ninResult = await nin.provider.verifyLiveness({
      countryCode: "NG",
      idType: "nin",
      identifier: "70123456789",
      selfieImage: "base64selfie",
      reference: "local-ref",
    });
    expect(ninResult).toEqual({
      status: "rejected",
      livenessPassed: true,
      identityMatched: false,
      reason: "face_mismatch",
    });
    expect(nin.calls[1].url).toBe(
      "https://sandbox.dojah.io/api/v1/kyc/nin/verify",
    );
    expect(JSON.parse(String(nin.calls[1].init?.body))).toMatchObject({
      nin: "70123456789",
    });

    const livenessFailed = makeProvider((url) => {
      if (url.endsWith("/api/v1/ml/liveness")) {
        return jsonResponse({
          entity: { liveness: { liveness_check: false } },
        });
      }
      throw new Error("should not verify selfie after failed liveness");
    });
    await expect(
      livenessFailed.provider.verifyLiveness({
        countryCode: "NG",
        idType: "bvn",
        identifier: "22222222222",
        selfieImage: "base64selfie",
        reference: "local-ref",
      }),
    ).resolves.toEqual({
      status: "action_required",
      livenessPassed: false,
      reason: "liveness_check_failed",
    });
    expect(livenessFailed.calls).toHaveLength(1);

    const retry = makeProvider((url) => {
      if (url.endsWith("/api/v1/ml/liveness")) {
        return jsonResponse({ entity: { liveness: { liveness_check: true } } });
      }
      return jsonResponse({ error: "resubmit" }, 422);
    });
    await expect(
      retry.provider.verifyLiveness({
        countryCode: "NG",
        idType: "bvn",
        identifier: "22222222222",
        selfieImage: "base64selfie",
        reference: "local-ref",
      }),
    ).resolves.toMatchObject({
      status: "action_required",
      livenessPassed: true,
      identityMatched: false,
    });

    const pending = makeProvider((url) => {
      if (url.endsWith("/api/v1/ml/liveness")) {
        return jsonResponse({ entity: { liveness: { liveness_check: true } } });
      }
      return jsonResponse({ entity: { bvn: "2*****22222" } });
    });
    await expect(
      pending.provider.verifyLiveness({
        countryCode: "NG",
        idType: "bvn",
        identifier: "22222222222",
        selfieImage: "base64selfie",
        reference: "local-ref",
      }),
    ).resolves.toMatchObject({
      status: "pending_review",
      livenessPassed: true,
    });

    const international = makeProvider(() =>
      jsonResponse({ entity: { liveness: { liveness_check: true } } }),
    );
    await expect(
      international.provider.verifyLiveness({
        countryCode: "GB",
        idType: "international",
        identifier: "AB12",
        selfieImage: "base64selfie",
        reference: "local-ref",
      }),
    ).resolves.toEqual({
      status: "pending_review",
      livenessPassed: true,
      reason: "manual_review",
    });
    expect(international.calls).toHaveLength(1);
  });

  it("polls a verification result and treats Completed+status=false as failed", async () => {
    const completed = makeProvider(() =>
      jsonResponse({
        reference_id: "DJ-1",
        verification_status: "Completed",
        status: true,
        data: {
          selfie: { status: true },
          id: { status: true },
        },
      }),
    );
    await expect(
      completed.provider.getVerification({ reference: "DJ-1" }),
    ).resolves.toEqual({
      status: "Completed",
      livenessPassed: true,
      identityMatched: true,
      reason: null,
    });
    expect(completed.calls[0].url).toBe(
      "https://sandbox.dojah.io/api/v1/kyc/verification?reference_id=DJ-1",
    );

    const notPassed = makeProvider(() =>
      jsonResponse({
        verification_status: "Completed",
        status: false,
        data: { selfie: { status: true }, id: { status: false } },
      }),
    );
    await expect(
      notPassed.provider.getVerification({ reference: "DJ-2" }),
    ).resolves.toEqual({
      status: "failed",
      livenessPassed: true,
      identityMatched: false,
      reason: "verification_failed",
    });

    const missing = makeProvider(() => jsonResponse({ error: "not found" }, 404));
    await expect(
      missing.provider.getVerification({ reference: "DJ-3" }),
    ).resolves.toBeNull();

    const noStatus = makeProvider(() => jsonResponse({ data: {} }));
    await expect(
      noStatus.provider.getVerification({ reference: "DJ-4" }),
    ).resolves.toBeNull();
  });

  it("verifies webhook signatures with either Dojah header and fails closed", () => {
    const { provider } = makeProvider(() => jsonResponse({}));
    const rawBody = JSON.stringify({ reference_id: "ps-1", status: "Completed" });

    expect(
      provider.verifyWebhook(
        rawBody,
        new Headers({ "x-dojah-signature": hmacSignature(rawBody, "dojah-webhook-secret") }),
      ),
    ).toBe(true);
    expect(
      provider.verifyWebhook(
        rawBody,
        new Headers({ "x-dojah-signature-v2": v2Signature("dojah-secret-key") }),
      ),
    ).toBe(true);
    expect(
      provider.verifyWebhook(
        rawBody,
        new Headers({ "x-dojah-signature": "deadbeef" }),
      ),
    ).toBe(false);
    expect(
      provider.verifyWebhook(
        rawBody,
        new Headers({ "x-dojah-signature-v2": v2Signature("wrong-key") }),
      ),
    ).toBe(false);
    expect(provider.verifyWebhook(rawBody, new Headers())).toBe(false);
  });

  it("parses Dojah webhook payloads including nested step statuses", () => {
    const { provider } = makeProvider(() => jsonResponse({}));

    const parsed = provider.parseWebhook(
      JSON.stringify({
        event_id: "evt-1",
        event_type: "kyc_widget",
        reference_id: "ps-kyc-1",
        verification_status: "Completed",
        status: true,
        data: {
          selfie: { status: true },
          id: { status: true },
        },
      }),
    );
    expect(parsed).toEqual({
      eventId: "evt-1",
      reference: "ps-kyc-1",
      eventType: "kyc_widget",
      status: {
        status: "Completed",
        livenessPassed: true,
        identityMatched: true,
        reason: null,
      },
    });

    const failed = provider.parseWebhook(
      JSON.stringify({
        reference_id: "ps-kyc-2",
        verification_status: "Completed",
        status: false,
        data: { selfie: { status: true }, id: { status: false } },
      }),
    );
    expect(failed?.status).toEqual({
      status: "failed",
      livenessPassed: true,
      identityMatched: false,
      reason: "verification_failed",
    });

    const livenessFailed = provider.parseWebhook(
      JSON.stringify({
        reference_id: "ps-kyc-3",
        verification_status: "Completed",
        status: true,
        data: { selfie: { status: false } },
      }),
    );
    expect(livenessFailed?.status).toMatchObject({
      status: "Completed",
      livenessPassed: false,
    });

    expect(provider.parseWebhook("{nope")).toBeNull();
    expect(provider.parseWebhook(JSON.stringify({ status: "Completed" }))).toBeNull();
    expect(
      provider.parseWebhook(JSON.stringify({ reference_id: "ps-kyc-4" })),
    ).toBeNull();
  });
});
