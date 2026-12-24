import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, isNull, or } from "drizzle-orm";
import {
  GET as kycGET,
} from "@/app/api/v1/kyc/route";
import { POST as kycStartPOST } from "@/app/api/v1/kyc/start/route";
import { GET as kycVerificationGET } from "@/app/api/v1/kyc/[id]/route";
import { POST as kycCodePOST } from "@/app/api/v1/kyc/[id]/code/route";
import { POST as kycResendPOST } from "@/app/api/v1/kyc/[id]/resend-code/route";
import { POST as kycLivenessPOST } from "@/app/api/v1/kyc/[id]/liveness/route";
import { POST as kycWebhookPOST } from "@/app/api/webhooks/kyc/route";
import { PATCH as profilePATCH } from "@/app/api/v1/profile/route";
import {
  authzErrorResponse,
} from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { decryptIdentifier, encryptIdentifier } from "@/lib/crypto/encryption";
import { createStubKycProvider, STUB_OTP_CODE } from "@/lib/kyc/stub";
import {
  getFinancialEligibility,
  kycEligibilityErrorResponse,
  requireEligibleFinancialUser,
} from "@/lib/kyc/eligibility";
import { setKycProvider } from "@/lib/kyc/provider";
import type { KycProvider } from "@/lib/kyc/provider-types";
import {
  hmacSignature,
  v2Signature,
} from "@/lib/kyc/webhook-signature";
import * as schema from "@/lib/db/schema";
import { createTestDb } from "./helpers/db";
import {
  apiRequest,
  registerVerifiedUser,
  type VerifiedUser,
} from "./helpers/auth";
import { restoreMailSender } from "./helpers/mail";

const { db, client } = createTestDb();

const WEBHOOK_SECRET = "test-kyc-webhook-secret";
const WEBHOOK_API_KEY = "test-kyc-api-key";
const BVN = "22222222222";
const NIN = "70123456789";

function selfie(marker = "selfie-image-ok-1234"): string {
  return Buffer.from(marker).toString("base64");
}

function verificationCtx(id: string) {
  return { params: Promise.resolve({ id }) };
}

async function saveProfile(
  user: VerifiedUser,
  body: { countryCode: string; phone: string },
) {
  const res = await profilePATCH(
    apiRequest("/api/v1/profile", {
      method: "PATCH",
      body,
      cookies: user.cookie,
    }),
  );
  expect(res.status).toBe(200);
}

async function saveNigeriaProfile(user: VerifiedUser) {
  await saveProfile(user, { countryCode: "NG", phone: "08012345678" });
}

async function saveGhanaProfile(user: VerifiedUser) {
  await saveProfile(user, { countryCode: "GH", phone: "024 123 4567" });
}

function startKyc(body: unknown, cookie?: string) {
  return kycStartPOST(
    apiRequest("/api/v1/kyc/start", {
      method: "POST",
      body,
      cookies: cookie,
    }),
  );
}

function getKyc(cookie?: string) {
  return kycGET(apiRequest("/api/v1/kyc", { cookies: cookie }));
}

function getVerification(id: string, cookie?: string, query = "") {
  return kycVerificationGET(
    apiRequest(`/api/v1/kyc/${id}${query}`, { cookies: cookie }),
    verificationCtx(id),
  );
}

function submitCode(id: string, body: unknown, cookie?: string) {
  return kycCodePOST(
    apiRequest(`/api/v1/kyc/${id}/code`, {
      method: "POST",
      body,
      cookies: cookie,
    }),
    verificationCtx(id),
  );
}

function resendCode(id: string, cookie?: string) {
  return kycResendPOST(
    apiRequest(`/api/v1/kyc/${id}/resend-code`, {
      method: "POST",
      cookies: cookie,
    }),
    verificationCtx(id),
  );
}

function submitLiveness(id: string, body: unknown, cookie?: string) {
  return kycLivenessPOST(
    apiRequest(`/api/v1/kyc/${id}/liveness`, {
      method: "POST",
      body,
      cookies: cookie,
    }),
    verificationCtx(id),
  );
}

function sendWebhook(
  rawBody: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return kycWebhookPOST(
    apiRequest("/api/webhooks/kyc", {
      method: "POST",
      rawBody,
      headers,
    }),
  );
}

function signedHeaders(rawBody: string): Record<string, string> {
  return { "x-dojah-signature": hmacSignature(rawBody, WEBHOOK_SECRET) };
}

async function startNigeriaKyc(
  user: VerifiedUser,
  idType: "bvn" | "nin" = "bvn",
) {
  const res = await startKyc(
    { idType, identifier: idType === "bvn" ? BVN : NIN },
    user.cookie,
  );
  expect(res.status).toBe(201);
  return (await res.json()).data.verification as {
    id: string;
    status: string;
    stage: string;
  };
}

async function startToLiveness(
  user: VerifiedUser,
  idType: "bvn" | "nin" = "bvn",
) {
  const verification = await startNigeriaKyc(user, idType);
  const codeRes = await submitCode(
    verification.id,
    { code: STUB_OTP_CODE },
    user.cookie,
  );
  expect(codeRes.status).toBe(200);
  return verification;
}

async function getRow(userId: string) {
  const [row] = await db
    .select()
    .from(schema.kycVerifications)
    .where(eq(schema.kycVerifications.userId, userId))
    .orderBy(schema.kycVerifications.createdAt);
  return row;
}

async function getKycAudit(userId: string) {
  return db
    .select()
    .from(schema.auditLogs)
    .where(
      or(
        eq(schema.auditLogs.actorId, userId),
        isNull(schema.auditLogs.actorId),
      ),
    );
}

async function createPendingVerification(userId: string, reference: string) {
  const now = new Date();
  const [row] = await db
    .insert(schema.kycVerifications)
    .values({
      userId,
      provider: "stub",
      providerReference: reference,
      idType: "bvn",
      idLast4: "2222",
      encryptedIdentifier: encryptIdentifier(BVN),
      status: "pending_review",
      livenessStatus: "pending",
      providerPayload: {
        stage: "pending_review",
        requiresCode: true,
        requiresLiveness: true,
        codeVerified: true,
        identityVerified: true,
      },
      attemptNo: 1,
      submittedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  await db
    .update(schema.userProfiles)
    .set({ kycStatus: "pending_review", updatedAt: now })
    .where(eq(schema.userProfiles.userId, userId));
  return row;
}

let user: VerifiedUser;

beforeEach(async () => {
  await db.delete(schema.webhookEvents);
  await db.delete(schema.kycVerifications);
  await db.delete(schema.userProfiles);
  await db.delete(schema.auditLogs);
  await db.delete(schema.rateLimits);
  setKycProvider(null);
  user = await registerVerifiedUser(db);
});

afterEach(() => {
  setKycProvider(null);
  restoreMailSender();
});

afterAll(async () => {
  await client.end({ timeout: 5 });
});

describe("KYC API authentication and prerequisites", () => {
  it("rejects unauthenticated requests on every KYC endpoint and webhook signature failures", async () => {
    const responses = await Promise.all([
      getKyc(),
      startKyc({ idType: "bvn", identifier: BVN }),
      getVerification(randomUUID()),
      submitCode(randomUUID(), { code: STUB_OTP_CODE }),
      resendCode(randomUUID()),
      submitLiveness(randomUUID(), { image: selfie() }),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe("UNAUTHORIZED");
    }

    const badWebhook = await sendWebhook(
      JSON.stringify({ reference_id: "ref", verification_status: "Completed" }),
      { "x-dojah-signature": "not-valid" },
    );
    expect(badWebhook.status).toBe(401);
    expect((await badWebhook.json()).error.code).toBe("INVALID_SIGNATURE");
  });

  it("requires a complete profile before starting verification", async () => {
    const res = await startKyc({ idType: "bvn", identifier: BVN }, user.cookie);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("PROFILE_INCOMPLETE");
    expect(await db.select().from(schema.kycVerifications)).toHaveLength(0);
  });

  it("requires a verified email before starting verification", async () => {
    await saveNigeriaProfile(user);
    await db
      .update(schema.users)
      .set({ emailVerified: false })
      .where(eq(schema.users.id, user.user.id));

    const res = await startKyc({ idType: "bvn", identifier: BVN }, user.cookie);
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("EMAIL_NOT_VERIFIED");
    expect(await db.select().from(schema.kycVerifications)).toHaveLength(0);
  });

  it("returns onboarding KYC overview with masked details only", async () => {
    await saveNigeriaProfile(user);
    const res = await getKyc(user.cookie);
    expect(res.status).toBe(200);
    const body = await res.json();
    const kyc = body.data.kyc;
    expect(kyc).toMatchObject({
      status: "not_started",
      statusLabel: "Not started",
      livenessStatus: "not_started",
      livenessLabel: "Not started",
      idType: null,
      maskedIdentifier: null,
      actionMessage: null,
      canStart: true,
      verification: null,
      flow: {
        countryCode: "NG",
        path: "nigeria",
        requiresCode: true,
        requiresLiveness: true,
        idTypes: ["bvn", "nin"],
      },
    });
    expect(JSON.stringify(body)).not.toContain("08012345678");
  });
});

describe("KYC start validation", () => {
  beforeEach(async () => {
    await saveNigeriaProfile(user);
  });

  it("rejects invalid JSON, missing id type and invalid identifiers without echoing them", async () => {
    const badJson = await kycStartPOST(
      apiRequest("/api/v1/kyc/start", {
        method: "POST",
        rawBody: "{nope",
        cookies: user.cookie,
      }),
    );
    expect(badJson.status).toBe(400);
    expect((await badJson.json()).error.code).toBe("INVALID_JSON");

    const missing = await startKyc({}, user.cookie);
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toMatchObject({
      code: "VALIDATION_ERROR",
      fields: { idType: "Choose BVN or NIN." },
    });

    for (const identifier of ["12345", "1234567890a", "123456789012"]) {
      const res = await startKyc({ idType: "bvn", identifier }, user.cookie);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.fields.identifier).toContain("11-digit BVN");
      expect(JSON.stringify(body)).not.toContain(identifier);
    }

    const unsupported = await startKyc(
      { idType: "passport", identifier: BVN },
      user.cookie,
    );
    expect(unsupported.status).toBe(400);
    expect((await unsupported.json()).error.fields.idType).toBe(
      "Choose BVN or NIN.",
    );

    expect(await db.select().from(schema.kycVerifications)).toHaveLength(0);
    const [profile] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(profile.kycStatus).toBe("not_started");
  });

  it("rejects an identifier the provider cannot find or match", async () => {
    const notFound = await startKyc(
      { idType: "bvn", identifier: "00000000000" },
      user.cookie,
    );
    expect(notFound.status).toBe(422);
    expect((await notFound.json()).error).toMatchObject({
      code: "IDENTITY_CHECK_FAILED",
      message: "We couldn't verify those details. Check them and try again.",
      fields: { identifier: "Check the BVN and try again." },
    });

    const mismatch = await startKyc(
      { idType: "bvn", identifier: "11111111111" },
      user.cookie,
    );
    expect(mismatch.status).toBe(422);
    expect((await mismatch.json()).error.code).toBe("IDENTITY_CHECK_FAILED");
    expect(await db.select().from(schema.kycVerifications)).toHaveLength(0);
  });

  it("rate limits repeated start attempts", async () => {
    await db.insert(schema.rateLimits).values({
      id: randomUUID(),
      key: `kyc:start:${user.user.id}`,
      count: 5,
      lastRequest: Date.now(),
    });
    const res = await startKyc({ idType: "bvn", identifier: BVN }, user.cookie);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect((await res.json()).error.code).toBe("RATE_LIMITED");
    expect(await db.select().from(schema.kycVerifications)).toHaveLength(0);
  });

  it("returns a clear provider-unavailable error when credentials are missing", async () => {
    const unconfigured: KycProvider = {
      ...createStubKycProvider(),
      name: "unconfigured",
      isConfigured: () => false,
    };
    setKycProvider(unconfigured);
    const res = await startKyc({ idType: "bvn", identifier: BVN }, user.cookie);
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("KYC_PROVIDER_UNAVAILABLE");
  });
});

describe("KYC verification flow", () => {
  beforeEach(async () => {
    await saveNigeriaProfile(user);
  });

  it("runs start → code → liveness → approved, encrypts identifiers at rest and never returns raw data", async () => {
    const startRes = await startKyc(
      { idType: "bvn", identifier: "222 2222 2222" },
      user.cookie,
    );
    expect(startRes.status).toBe(201);
    const startBody = await startRes.json();
    expect(startBody.data).toMatchObject({
      resumed: false,
      created: true,
      challenge: {
        codeSent: true,
        maskedDestination: "+234 80••••••78",
      },
      verification: {
        idType: "bvn",
        maskedIdentifier: "BVN •••• 2222",
        status: "in_progress",
        statusLabel: "In progress",
        livenessStatus: "not_started",
        livenessLabel: "Not started",
        stage: "awaiting_code",
        attemptNo: 1,
        canResume: true,
        requiresCode: true,
        requiresLiveness: true,
        codeVerified: false,
        actionMessage: null,
        submittedAt: expect.any(String),
        approvedAt: null,
      },
    });
    const startSerialized = JSON.stringify(startBody);
    expect(startSerialized).not.toContain(BVN);
    expect(startSerialized).not.toContain("encryptedIdentifier");
    expect(startSerialized).not.toContain("providerPayload");
    expect(startSerialized).not.toContain("otpReference");
    expect(startSerialized).not.toContain("08012345678");
    const verificationId = startBody.data.verification.id as string;

    const row = await getRow(user.user.id);
    expect(row.encryptedIdentifier).not.toContain(BVN);
    expect(decryptIdentifier(row.encryptedIdentifier)).toBe(BVN);
    expect(row.idLast4).toBe("2222");
    expect(row.provider).toBe("stub");
    expect(JSON.stringify(row.providerPayload)).not.toContain(BVN);

    const [profile] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(profile.kycStatus).toBe("in_progress");

    // Invalid code shape and wrong code.
    const badCode = await submitCode(verificationId, { code: "12" }, user.cookie);
    expect(badCode.status).toBe(400);
    expect((await badCode.json()).error.fields.code).toContain("4-10 digit");

    const wrongCode = await submitCode(
      verificationId,
      { code: "9999" },
      user.cookie,
    );
    expect(wrongCode.status).toBe(400);
    expect((await wrongCode.json()).error.code).toBe("INVALID_CODE");

    // Liveness before code is rejected.
    const earlyLiveness = await submitLiveness(
      verificationId,
      { image: selfie() },
      user.cookie,
    );
    expect(earlyLiveness.status).toBe(409);
    expect((await earlyLiveness.json()).error.code).toBe("CODE_REQUIRED");

    const codeRes = await submitCode(
      verificationId,
      { code: STUB_OTP_CODE },
      user.cookie,
    );
    expect(codeRes.status).toBe(200);
    const codeBody = await codeRes.json();
    expect(codeBody.data.verification).toMatchObject({
      status: "in_progress",
      stage: "awaiting_liveness",
      codeVerified: true,
      livenessStatus: "not_started",
    });

    // Resending after the code is verified is rejected.
    const lateResend = await resendCode(verificationId, user.cookie);
    expect(lateResend.status).toBe(409);
    expect((await lateResend.json()).error.code).toBe("INVALID_STATE");

    // Invalid selfie payload.
    const badSelfie = await submitLiveness(
      verificationId,
      { image: "tiny" },
      user.cookie,
    );
    expect(badSelfie.status).toBe(400);
    expect((await badSelfie.json()).error.fields.image).toContain("selfie");

    // Liveness failure → action_required, then retry → approved.
    const failedLiveness = await submitLiveness(
      verificationId,
      { image: selfie("LIVENESS_FAIL-selfie") },
      user.cookie,
    );
    expect(failedLiveness.status).toBe(200);
    const failedBody = await failedLiveness.json();
    expect(failedBody.data.verification).toMatchObject({
      status: "action_required",
      statusLabel: "Action required",
      livenessStatus: "failed",
      livenessLabel: "Failed",
      stage: "awaiting_liveness",
      canResume: true,
    });
    expect(failedBody.data.verification.actionMessage).toContain("liveness");

    const approvedRes = await submitLiveness(
      verificationId,
      { image: selfie() },
      user.cookie,
    );
    expect(approvedRes.status).toBe(200);
    const approvedBody = await approvedRes.json();
    expect(approvedBody.data.verification).toMatchObject({
      id: verificationId,
      status: "approved",
      statusLabel: "Approved",
      livenessStatus: "passed",
      livenessLabel: "Passed",
      stage: "complete",
      canResume: false,
      approvedAt: expect.any(String),
      actionMessage: null,
      nextStep: null,
    });
    const approvedSerialized = JSON.stringify(approvedBody);
    expect(approvedSerialized).not.toContain(BVN);
    expect(approvedSerialized).not.toContain(row.encryptedIdentifier);

    const [approvedRow] = await db
      .select()
      .from(schema.kycVerifications)
      .where(eq(schema.kycVerifications.id, verificationId));
    expect(approvedRow.status).toBe("approved");
    expect(approvedRow.livenessStatus).toBe("passed");
    expect(approvedRow.approvedAt).toBeTruthy();
    expect(approvedRow.providerPayload).toMatchObject({
      livenessAttempts: 2,
      codeVerified: true,
    });

    const [approvedProfile] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(approvedProfile.kycStatus).toBe("approved");

    const overviewRes = await getKyc(user.cookie);
    expect(overviewRes.status).toBe(200);
    const overview = (await overviewRes.json()).data.kyc;
    expect(overview).toMatchObject({
      status: "approved",
      canStart: false,
      livenessStatus: "passed",
      maskedIdentifier: "BVN •••• 2222",
      actionMessage: null,
      nextStep: null,
      verification: { id: verificationId, status: "approved" },
    });
    expect(JSON.stringify(overview)).not.toContain(BVN);

    // Starting again once approved is rejected.
    const repeat = await startKyc({ idType: "bvn", identifier: BVN }, user.cookie);
    expect(repeat.status).toBe(409);
    expect((await repeat.json()).error.code).toBe("ALREADY_APPROVED");

    // Audit trail records transitions without raw identifiers.
    const audit = await getKycAudit(user.user.id);
    const actions = audit.map((entry) => entry.action);
    expect(actions).toContain("kyc.started");
    expect(actions).toContain("kyc.code_verified");
    expect(actions).toContain("kyc.status_updated");
    const statusAudit = audit.filter((entry) => entry.action === "kyc.status_updated");
    expect(statusAudit.length).toBeGreaterThanOrEqual(3);
    const auditSerialized = JSON.stringify(audit);
    expect(auditSerialized).not.toContain(BVN);
    expect(auditSerialized).not.toContain(row.encryptedIdentifier);
  });

  it("resumes an in-progress attempt without repeating provider calls and blocks method switches", async () => {
    const base = createStubKycProvider();
    let identityCalls = 0;
    let sendCalls = 0;
    const spy: KycProvider = {
      ...base,
      async verifyIdentity(input) {
        identityCalls += 1;
        return base.verifyIdentity(input);
      },
      async sendCode(input) {
        sendCalls += 1;
        return base.sendCode(input);
      },
    };
    setKycProvider(spy);

    const first = await startKyc({ idType: "bvn", identifier: BVN }, user.cookie);
    expect(first.status).toBe(201);
    const firstVerification = (await first.json()).data.verification;

    const resumed = await startKyc(
      { idType: "bvn", identifier: "22222222222" },
      user.cookie,
    );
    expect(resumed.status).toBe(200);
    const resumedBody = await resumed.json();
    expect(resumedBody.data).toMatchObject({
      resumed: true,
      created: false,
      challenge: { codeSent: true },
    });
    expect(resumedBody.data.verification.id).toBe(firstVerification.id);
    expect(identityCalls).toBe(1);
    expect(sendCalls).toBe(1);

    const switchType = await startKyc(
      { idType: "nin", identifier: NIN },
      user.cookie,
    );
    expect(switchType.status).toBe(409);
    expect((await switchType.json()).error.code).toBe("VERIFICATION_IN_PROGRESS");

    const switchIdentifier = await startKyc(
      { idType: "bvn", identifier: "33333333333" },
      user.cookie,
    );
    expect(switchIdentifier.status).toBe(409);
    expect((await switchIdentifier.json()).error.code).toBe(
      "VERIFICATION_IN_PROGRESS",
    );

    // Resending issues a fresh OTP challenge.
    const resent = await resendCode(firstVerification.id, user.cookie);
    expect(resent.status).toBe(200);
    expect((await resent.json()).data.challenge).toMatchObject({
      codeSent: true,
      maskedDestination: "+234 80••••••78",
    });
    expect(sendCalls).toBe(2);
  });

  it("maps face mismatch to rejected and allows a new attempt with incremented attempt number", async () => {
    const verification = await startToLiveness(user, "nin");

    const res = await submitLiveness(
      verification.id,
      { image: selfie("FACE_MISMATCH-selfie") },
      user.cookie,
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.verification).toMatchObject({
      status: "rejected",
      statusLabel: "Rejected",
      livenessStatus: "passed",
      stage: "rejected",
    });
    expect(body.data.verification.actionMessage).toContain("selfie");

    const retry = await startKyc(
      { idType: "nin", identifier: NIN },
      user.cookie,
    );
    expect(retry.status).toBe(201);
    const retryBody = await retry.json();
    expect(retryBody.data.verification).toMatchObject({
      status: "in_progress",
      attemptNo: 2,
      idType: "nin",
      maskedIdentifier: "NIN •••• 6789",
    });
    expect(retryBody.data.verification.id).not.toBe(verification.id);
  });

  it("holds pending-review results, blocks new starts and supports polling via the status endpoint", async () => {
    const verification = await startToLiveness(user, "bvn");
    const pending = await submitLiveness(
      verification.id,
      { image: selfie("PENDING_REVIEW-selfie") },
      user.cookie,
    );
    expect(pending.status).toBe(200);
    const pendingBody = await pending.json();
    expect(pendingBody.data.verification).toMatchObject({
      status: "pending_review",
      statusLabel: "Pending review",
      livenessStatus: "passed",
      stage: "pending_review",
    });
    expect(pendingBody.data.verification.actionMessage).toContain("review");

    const overview = await getKyc(user.cookie);
    expect((await overview.json()).data.kyc).toMatchObject({
      status: "pending_review",
      canStart: false,
      nextStep: expect.stringContaining("review"),
    });

    const blockedStart = await startKyc(
      { idType: "bvn", identifier: BVN },
      user.cookie,
    );
    expect(blockedStart.status).toBe(409);
    expect((await blockedStart.json()).error.code).toBe(
      "VERIFICATION_PENDING_REVIEW",
    );

    // Polling without refresh leaves the status unchanged.
    const beforePoll = await getVerification(verification.id, user.cookie);
    expect(beforePoll.status).toBe(200);
    expect((await beforePoll.json()).data.verification.status).toBe(
      "pending_review",
    );

    // A provider poll returning an approved result updates the stored state.
    const base = createStubKycProvider();
    let pollCalls = 0;
    setKycProvider({
      ...base,
      async getVerification() {
        pollCalls += 1;
        return {
          status: "Completed",
          livenessPassed: true,
          identityMatched: true,
        };
      },
    });

    const refreshed = await getVerification(
      verification.id,
      user.cookie,
      "?refresh=1",
    );
    expect(refreshed.status).toBe(200);
    const refreshedBody = await refreshed.json();
    expect(refreshedBody.data.verification).toMatchObject({
      status: "approved",
      livenessStatus: "passed",
      approvedAt: expect.any(String),
    });
    expect(pollCalls).toBe(1);

    const [profile] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(profile.kycStatus).toBe("approved");

    const refreshedAudit = await getKycAudit(user.user.id);
    expect(
      refreshedAudit.some(
        (entry) =>
          entry.action === "kyc.status_updated" &&
          entry.actorType === "system" &&
          (entry.metadata as { source?: string } | null)?.source === "poll",
      ),
    ).toBe(true);
  });

  it("goes straight to liveness without a code when the provider verifies identity synchronously", async () => {
    const stub = createStubKycProvider();
    let codeCalls = 0;
    setKycProvider({
      ...stub,
      name: "dojah",
      requiresVerificationCode: false,
      async sendCode(input) {
        codeCalls += 1;
        return stub.sendCode(input);
      },
    });

    const overviewRes = await getKyc(user.cookie);
    expect(overviewRes.status).toBe(200);
    const overview = (await overviewRes.json()).data.kyc;
    expect(overview.flow.requiresCode).toBe(false);
    expect(overview.flow.instructions).not.toContain("code");

    const startRes = await startKyc(
      { idType: "bvn", identifier: BVN },
      user.cookie,
    );
    expect(startRes.status).toBe(201);
    const startBody = await startRes.json();
    expect(startBody.data).toMatchObject({
      challenge: null,
      resumed: false,
      created: true,
      verification: {
        idType: "bvn",
        status: "in_progress",
        stage: "awaiting_liveness",
        requiresCode: false,
        requiresLiveness: true,
        codeVerified: true,
        livenessStatus: "not_started",
      },
    });
    expect(codeCalls).toBe(0);

    const verificationId = startBody.data.verification.id as string;
    const row = await getRow(user.user.id);
    expect(row.providerPayload).toMatchObject({ stage: "awaiting_liveness" });

    const codeAttempt = await resendCode(verificationId, user.cookie);
    expect(codeAttempt.status).toBe(409);
    expect((await codeAttempt.json()).error.code).toBe("INVALID_STATE");

    const livenessRes = await submitLiveness(
      verificationId,
      { image: selfie() },
      user.cookie,
    );
    expect(livenessRes.status).toBe(200);
    expect((await livenessRes.json()).data.verification).toMatchObject({
      status: "approved",
      livenessStatus: "passed",
      stage: "complete",
    });
  });

  it("keeps one user's verification private from another user", async () => {
    const verification = await startNigeriaKyc(user);
    const other = await registerVerifiedUser(db, { firstName: "Grace" });

    const res = await getVerification(verification.id, other.cookie);
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("NOT_FOUND");

    for (const attempt of [
      submitCode(verification.id, { code: STUB_OTP_CODE }, other.cookie),
      resendCode(verification.id, other.cookie),
      submitLiveness(verification.id, { image: selfie() }, other.cookie),
    ]) {
      const response = await attempt;
      expect(response.status).toBe(404);
    }
  });

  it("rate limits wrong codes, resends and liveness attempts", async () => {
    const verification = await startNigeriaKyc(user);

    for (let i = 0; i < 5; i += 1) {
      const wrong = await submitCode(
        verification.id,
        { code: "9999" },
        user.cookie,
      );
      expect(wrong.status).toBe(400);
    }
    const limitedCode = await submitCode(
      verification.id,
      { code: STUB_OTP_CODE },
      user.cookie,
    );
    expect(limitedCode.status).toBe(429);
    expect(limitedCode.headers.get("Retry-After")).toBeTruthy();

    // Resend limit: 3 per minute per verification.
    await db.delete(schema.rateLimits);
    for (let i = 0; i < 3; i += 1) {
      const resend = await resendCode(verification.id, user.cookie);
      expect(resend.status).toBe(200);
    }
    const limitedResend = await resendCode(verification.id, user.cookie);
    expect(limitedResend.status).toBe(429);

    // Liveness limit: 5 per minute per verification.
    await db.delete(schema.rateLimits);
    const codeRes = await submitCode(
      verification.id,
      { code: STUB_OTP_CODE },
      user.cookie,
    );
    expect(codeRes.status).toBe(200);
    for (let i = 0; i < 5; i += 1) {
      const fail = await submitLiveness(
        verification.id,
        { image: selfie("LIVENESS_FAIL-selfie") },
        user.cookie,
      );
      expect(fail.status).toBe(200);
    }
    const limitedLiveness = await submitLiveness(
      verification.id,
      { image: selfie() },
      user.cookie,
    );
    expect(limitedLiveness.status).toBe(429);
  });
});

describe("KYC international (manual review) flow", () => {
  beforeEach(async () => {
    await saveGhanaProfile(user);
  });

  it("validates configured international fields and moves to pending review without code/liveness", async () => {
    const missing = await startKyc({ idType: "international" }, user.cookie);
    expect(missing.status).toBe(400);
    const missingBody = await missing.json();
    expect(missingBody.error.fields).toMatchObject({
      documentType: "Choose the identity document you will use.",
      documentNumber: "Document number is required.",
      dateOfBirth: "Date of birth is required.",
    });

    const futureDob = await startKyc(
      {
        idType: "international",
        documentType: "passport",
        documentNumber: "AB12",
        dateOfBirth: "2999-01-01",
      },
      user.cookie,
    );
    expect(futureDob.status).toBe(400);
    expect((await futureDob.json()).error.fields.dateOfBirth).toContain("future");

    const invalidDoc = await startKyc(
      {
        idType: "international",
        documentType: "passport",
        documentNumber: "AB12",
        dateOfBirth: "1990-01-01",
        address: "x".repeat(201),
      },
      user.cookie,
    );
    expect(invalidDoc.status).toBe(400);
    expect((await invalidDoc.json()).error.fields.address).toContain("200");

    const start = await startKyc(
      {
        idType: "international",
        documentType: "passport",
        documentNumber: "AB12",
        dateOfBirth: "1990-01-01",
        address: "1 Test Street, Accra",
      },
      user.cookie,
    );
    expect(start.status).toBe(201);
    const startBody = await start.json();
    expect(startBody.data).toMatchObject({
      challenge: null,
      resumed: false,
      created: true,
      verification: {
        idType: "international",
        maskedIdentifier: "ID •••• ••12",
        status: "pending_review",
        stage: "pending_review",
        requiresCode: false,
        requiresLiveness: false,
        codeVerified: true,
        livenessStatus: "not_started",
      },
    });
    expect(JSON.stringify(startBody)).not.toContain("AB12");
    expect(JSON.stringify(startBody)).not.toContain("1 Test Street");

    const row = await getRow(user.user.id);
    expect(row.encryptedIdentifier).not.toContain("AB12");
    expect(JSON.parse(decryptIdentifier(row.encryptedIdentifier))).toEqual({
      documentNumber: "AB12",
      documentType: "passport",
      dateOfBirth: "1990-01-01",
      address: "1 Test Street, Accra",
    });

    const verificationId = startBody.data.verification.id as string;
    const codeAttempt = await submitCode(
      verificationId,
      { code: STUB_OTP_CODE },
      user.cookie,
    );
    expect(codeAttempt.status).toBe(409);
    expect((await codeAttempt.json()).error.code).toBe("INVALID_STATE");

    const livenessAttempt = await submitLiveness(
      verificationId,
      { image: selfie() },
      user.cookie,
    );
    expect(livenessAttempt.status).toBe(409);
    expect((await livenessAttempt.json()).error.code).toBe(
      "VERIFICATION_PENDING_REVIEW",
    );
  });
});

describe("KYC provider webhook", () => {
  beforeEach(async () => {
    await saveNigeriaProfile(user);
  });

  it("approves once for a valid signed delivery and treats duplicates as no-ops", async () => {
    const reference = `ps-kyc-${randomUUID()}`;
    const verification = await createPendingVerification(
      user.user.id,
      reference,
    );
    const payload = JSON.stringify({
      event_id: "evt-approve-1",
      event_type: "kyc.verification",
      reference_id: reference,
      verification_status: "Completed",
      status: true,
      data: { selfie: { status: true }, id: { status: true } },
    });

    const res = await sendWebhook(payload, signedHeaders(payload));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ received: true });

    const [updated] = await db
      .select()
      .from(schema.kycVerifications)
      .where(eq(schema.kycVerifications.id, verification.id));
    expect(updated.status).toBe("approved");
    expect(updated.livenessStatus).toBe("passed");
    expect(updated.approvedAt).toBeTruthy();
    const [profile] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(profile.kycStatus).toBe("approved");

    const events = await db.select().from(schema.webhookEvents);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      provider: "stub",
      eventId: "evt-approve-1",
      status: "processed",
    });
    expect(JSON.stringify(events[0].payload)).not.toContain(BVN);

    const auditBefore = (await getKycAudit(user.user.id)).length;
    const duplicate = await sendWebhook(payload, signedHeaders(payload));
    expect(duplicate.status).toBe(200);
    expect((await duplicate.json()).data).toEqual({
      received: true,
      duplicate: true,
    });
    expect(await db.select().from(schema.webhookEvents)).toHaveLength(1);
    expect((await getKycAudit(user.user.id)).length).toBe(auditBefore);
  });

  it("accepts the v2 signature header and ignores unknown references", async () => {
    const reference = `ps-kyc-${randomUUID()}`;
    await createPendingVerification(user.user.id, reference);
    const payload = JSON.stringify({
      reference_id: reference,
      verification_status: "Completed",
      status: true,
    });
    const v2 = await sendWebhook(payload, {
      "x-dojah-signature-v2": v2Signature(WEBHOOK_API_KEY),
    });
    expect(v2.status).toBe(200);
    expect((await v2.json()).data).toEqual({ received: true });

    const unknownPayload = JSON.stringify({
      event_id: "evt-unknown",
      reference_id: "ps-kyc-does-not-exist",
      verification_status: "Completed",
      status: true,
    });
    const unknown = await sendWebhook(
      unknownPayload,
      signedHeaders(unknownPayload),
    );
    expect(unknown.status).toBe(200);
    expect((await unknown.json()).data).toEqual({
      received: true,
      ignored: true,
    });
    const ignoredEvent = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.eventId, "evt-unknown"));
    expect(ignoredEvent[0].status).toBe("ignored");
  });

  it("maps failure, abandonment and Completed+status=false without approving", async () => {
    const scenarios = [
      {
        eventId: "evt-failed",
        payload: { verification_status: "Failed", status: false },
        expected: { status: "rejected", livenessStatus: "failed" },
      },
      {
        eventId: "evt-abandoned",
        payload: { verification_status: "Abandoned", status: false },
        expected: { status: "action_required", livenessStatus: "action_required" },
      },
      {
        eventId: "evt-completed-false",
        payload: {
          verification_status: "Completed",
          status: false,
          data: { selfie: { status: true }, id: { status: false } },
        },
        expected: { status: "rejected", livenessStatus: "passed" },
      },
    ];

    let index = 0;
    for (const scenario of scenarios) {
      index += 1;
      const other = await registerVerifiedUser(db, {
        firstName: `Scenario${index}`,
      });
      await saveNigeriaProfile(other);
      const reference = `ps-kyc-${randomUUID()}`;
      const verification = await createPendingVerification(
        other.user.id,
        reference,
      );
      const payload = JSON.stringify({
        event_id: scenario.eventId,
        reference_id: reference,
        ...scenario.payload,
      });
      const res = await sendWebhook(payload, signedHeaders(payload));
      expect(res.status).toBe(200);

      const [updated] = await db
        .select()
        .from(schema.kycVerifications)
        .where(eq(schema.kycVerifications.id, verification.id));
      expect(updated.status).toBe(scenario.expected.status);
      expect(updated.livenessStatus).toBe(scenario.expected.livenessStatus);
      expect(updated.approvedAt).toBeNull();

      const [profile] = await db
        .select()
        .from(schema.userProfiles)
        .where(eq(schema.userProfiles.userId, other.user.id));
      expect(profile.kycStatus).toBe(scenario.expected.status);
    }
    expect(await db.select().from(schema.webhookEvents)).toHaveLength(3);
  });

  it("rejects invalid payloads and invalid signatures without changing state", async () => {
    const reference = `ps-kyc-${randomUUID()}`;
    await createPendingVerification(user.user.id, reference);

    const invalidPayload = "{not-json";
    const invalid = await sendWebhook(
      invalidPayload,
      signedHeaders(invalidPayload),
    );
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error.code).toBe("INVALID_PAYLOAD");

    const payload = JSON.stringify({
      reference_id: reference,
      verification_status: "Completed",
      status: true,
    });
    const badSignature = await sendWebhook(payload, {
      "x-dojah-signature": hmacSignature(payload, "wrong-secret"),
    });
    expect(badSignature.status).toBe(401);

    const [row] = await db
      .select()
      .from(schema.kycVerifications)
      .where(eq(schema.kycVerifications.providerReference, reference));
    expect(row.status).toBe("pending_review");
    expect(await db.select().from(schema.webhookEvents)).toHaveLength(0);
  });
});

describe("KYC sensitive data handling", () => {
  it("keeps raw BVN/NIN and phone numbers out of every API response, log and persisted audit payload", async () => {
    const methods = ["log", "info", "warn", "error", "debug"] as const;
    const spies = methods.map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    const rawNumericNin = "7012345";
    try {
      await saveNigeriaProfile(user);

      const invalidNin = await startKyc(
        { idType: "nin", identifier: rawNumericNin },
        user.cookie,
      );
      expect(invalidNin.status).toBe(400);
      const invalidNinText = await invalidNin.text();
      expect(invalidNinText).not.toContain(rawNumericNin);
      expect(JSON.parse(invalidNinText).error.fields.identifier).toContain(
        "11-digit",
      );

      const startRes = await startKyc(
        { idType: "bvn", identifier: "222 2222 2222" },
        user.cookie,
      );
      expect(startRes.status).toBe(201);
      const startText = await startRes.text();
      expect(startText).not.toContain(BVN);
      const verificationId = JSON.parse(startText).data.verification
        .id as string;

      const codeRes = await submitCode(
        verificationId,
        { code: STUB_OTP_CODE },
        user.cookie,
      );
      expect(codeRes.status).toBe(200);
      const codeText = await codeRes.text();
      expect(codeText).not.toContain(BVN);

      const livenessRes = await submitLiveness(
        verificationId,
        { image: selfie() },
        user.cookie,
      );
      expect(livenessRes.status).toBe(200);
      const livenessText = await livenessRes.text();
      expect(livenessText).not.toContain(BVN);
      expect(JSON.parse(livenessText).data.verification.status).toBe(
        "approved",
      );

      const overviewRes = await getKyc(user.cookie);
      expect(overviewRes.status).toBe(200);
      const overviewText = await overviewRes.text();
      expect(overviewText).not.toContain(BVN);
      expect(overviewText).not.toContain("08012345678");
      expect(overviewText).not.toContain("+2348012345678");

      const [row] = await db
        .select()
        .from(schema.kycVerifications)
        .where(eq(schema.kycVerifications.id, verificationId));
      expect(row.encryptedIdentifier).toBeTruthy();
      expect(row.encryptedIdentifier).not.toContain(BVN);

      const auditText = JSON.stringify(await getKycAudit(user.user.id));
      expect(auditText).not.toContain(BVN);
      expect(auditText).not.toContain(rawNumericNin);
      expect(auditText).not.toContain("08012345678");
      expect(auditText).not.toContain("+2348012345678");
      expect(auditText).not.toContain(row.encryptedIdentifier);

      const logged = spies
        .flatMap((spy) =>
          spy.mock.calls.map((args) =>
            args
              .map((value) =>
                typeof value === "string"
                  ? value
                  : value instanceof Error
                    ? `${value.message} ${value.stack ?? ""}`
                    : JSON.stringify(value),
              )
              .join(" "),
          ),
        )
        .join("\n");
      for (const secret of [
        BVN,
        rawNumericNin,
        "08012345678",
        "+2348012345678",
        row.encryptedIdentifier,
      ]) {
        expect(logged, `console output leaked ${secret}`).not.toContain(secret);
      }
      expect(logged).toBe("");
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe("financial eligibility guard", () => {
  // Representative restricted API action: every restricted route wraps its
  // handler in the same authenticated session + KYC eligibility guard.
  async function restrictedActionPOST(request: Request) {
    try {
      const session = await requireUser(request);
      await requireEligibleFinancialUser(session.user.id);
      return NextResponse.json({ data: { executed: true } });
    } catch (error) {
      const authz = authzErrorResponse(error);
      if (authz) return authz;
      const kyc = kycEligibilityErrorResponse(error);
      if (kyc) return kyc;
      throw error;
    }
  }

  async function callRestricted(cookie?: string) {
    return restrictedActionPOST(
      apiRequest("/api/v1/restricted-action", {
        method: "POST",
        cookies: cookie,
      }),
    );
  }

  async function setKycStatus(
    status: (typeof schema.kycStatusEnum.enumValues)[number],
  ) {
    await saveNigeriaProfile(user);
    await db
      .update(schema.userProfiles)
      .set({ kycStatus: status })
      .where(eq(schema.userProfiles.userId, user.user.id));
  }

  it("blocks unauthenticated requests with 401", async () => {
    const res = await callRestricted();
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHORIZED");
  });

  it("blocks every non-approved KYC status with a 403 and next step", async () => {
    const blocked = [
      "not_started",
      "in_progress",
      "pending_review",
      "action_required",
      "rejected",
      "reverification_required",
    ] as const;

    for (const status of blocked) {
      await setKycStatus(status);
      const eligibility = await getFinancialEligibility(user.user.id);
      expect(eligibility).toMatchObject({
        eligible: false,
        kycStatus: status,
        reason: "KYC_NOT_APPROVED",
      });
      expect(eligibility.nextStep).toBeTruthy();

      const res = await callRestricted(user.cookie);
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error).toMatchObject({
        code: "KYC_NOT_APPROVED",
        message: "Verify your identity to unlock this financial action.",
        details: {
          kycStatus: status,
          nextStep: eligibility.nextStep,
        },
      });
    }
  });

  it("allows an approved user through and matches the persisted eligibility", async () => {
    await setKycStatus("approved");
    const eligibility = await getFinancialEligibility(user.user.id);
    expect(eligibility).toEqual({
      eligible: true,
      kycStatus: "approved",
      reason: null,
      message: null,
      nextStep: null,
    });

    const res = await callRestricted(user.cookie);
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ executed: true });

    // A user without a profile row is not eligible.
    const other = await registerVerifiedUser(db, { firstName: "Grace" });
    expect(await getFinancialEligibility(other.user.id)).toMatchObject({
      eligible: false,
      kycStatus: "not_started",
    });
  });
});
