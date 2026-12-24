import fs from "node:fs";
import path from "node:path";
import { parse } from "dotenv";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { GET as kycGET } from "@/app/api/v1/kyc/route";
import { POST as kycStartPOST } from "@/app/api/v1/kyc/start/route";
import { POST as kycLivenessPOST } from "@/app/api/v1/kyc/[id]/liveness/route";
import { PATCH as profilePATCH } from "@/app/api/v1/profile/route";
import { decryptIdentifier } from "@/lib/crypto/encryption";
import { createDojahProvider } from "@/lib/kyc/dojah";
import { setKycProvider } from "@/lib/kyc/provider";
import * as schema from "@/lib/db/schema";
import { createTestDb } from "./helpers/db";
import {
  apiRequest,
  registerVerifiedUser,
  type VerifiedUser,
} from "./helpers/auth";

/**
 * Opt-in live smoke test against the real Dojah sandbox. Run with:
 *   KYC_LIVE_SMOKE=1 npx vitest run tests/kyc-live.test.ts
 *
 * Credentials are read from `.env` and never logged. The standard test suite
 * uses the deterministic stub provider instead.
 */
const liveEnabled = process.env.KYC_LIVE_SMOKE === "1";

const { db, client } = createTestDb();

function liveConfig() {
  const envPath = path.join(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) {
    throw new Error("Missing .env for live KYC smoke test");
  }
  const parsed = parse(fs.readFileSync(envPath, "utf8"));
  const baseUrl = parsed.KYC_API_BASE_URL || "https://sandbox.dojah.io";
  const apiKey = parsed.KYC_API_KEY;
  const appId = parsed.KYC_APP_ID;
  if (!apiKey || !appId) {
    throw new Error("KYC_API_KEY and KYC_APP_ID must be set in .env");
  }
  return { baseUrl, apiKey, appId };
}

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

function selfie() {
  return Buffer.from("paysplit-sandbox-selfie").toString("base64");
}

async function saveNigeriaProfile(user: VerifiedUser) {
  const res = await profilePATCH(
    apiRequest("/api/v1/profile", {
      method: "PATCH",
      body: { countryCode: "NG", phone: "08012345678" },
      cookies: user.cookie,
    }),
  );
  expect(res.status).toBe(200);
}

async function cleanup() {
  await db.delete(schema.webhookEvents);
  await db.delete(schema.kycVerifications);
  await db.delete(schema.userProfiles);
  await db.delete(schema.auditLogs);
  await db.delete(schema.rateLimits);
}

afterEach(() => {
  setKycProvider(null);
});

afterAll(async () => {
  await client.end({ timeout: 5 });
});

describe.skipIf(!liveEnabled)("Dojah sandbox live smoke", () => {
  it("approves a BVN verification and a NIN verification end to end", async () => {
    const config = liveConfig();
    const provider = createDojahProvider(config);
    expect(provider.isConfigured()).toBe(true);
    expect(provider.requiresVerificationCode).toBe(false);
    setKycProvider(provider);
    await cleanup();

    const bvnUser = await registerVerifiedUser(db, { firstName: "Ada" });
    await saveNigeriaProfile(bvnUser);

    const overview = await kycGET(
      apiRequest("/api/v1/kyc", { cookies: bvnUser.cookie }),
    );
    expect(overview.status).toBe(200);
    expect((await overview.json()).data.kyc.flow.requiresCode).toBe(false);

    const start = await kycStartPOST(
      apiRequest("/api/v1/kyc/start", {
        method: "POST",
        body: { idType: "bvn", identifier: "22222222222" },
        cookies: bvnUser.cookie,
      }),
    );
    expect(start.status).toBe(201);
    const startBody = await start.json();
    expect(startBody.data).toMatchObject({
      challenge: null,
      created: true,
      verification: {
        idType: "bvn",
        maskedIdentifier: "BVN •••• 2222",
        status: "in_progress",
        stage: "awaiting_liveness",
        requiresCode: false,
      },
    });
    expect(JSON.stringify(startBody)).not.toContain("22222222222");
    const bvnVerificationId = startBody.data.verification.id as string;

    const liveness = await kycLivenessPOST(
      apiRequest(`/api/v1/kyc/${bvnVerificationId}/liveness`, {
        method: "POST",
        body: { image: selfie() },
        cookies: bvnUser.cookie,
      }),
      ctx(bvnVerificationId),
    );
    expect(liveness.status).toBe(200);
    const livenessBody = await liveness.json();
    expect(livenessBody.data.verification).toMatchObject({
      status: "approved",
      statusLabel: "Approved",
      livenessStatus: "passed",
      stage: "complete",
    });
    expect(JSON.stringify(livenessBody)).not.toContain("22222222222");

    const [bvnRow] = await db
      .select()
      .from(schema.kycVerifications)
      .where(eq(schema.kycVerifications.id, bvnVerificationId));
    expect(bvnRow.provider).toBe("dojah");
    expect(bvnRow.encryptedIdentifier).not.toContain("22222222222");
    expect(decryptIdentifier(bvnRow.encryptedIdentifier)).toBe("22222222222");

    const [bvnProfile] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, bvnUser.user.id));
    expect(bvnProfile.kycStatus).toBe("approved");

    // NIN path against the same sandbox.
    const ninUser = await registerVerifiedUser(db, { firstName: "Grace" });
    await saveNigeriaProfile(ninUser);
    const ninStart = await kycStartPOST(
      apiRequest("/api/v1/kyc/start", {
        method: "POST",
        body: { idType: "nin", identifier: "70123456789" },
        cookies: ninUser.cookie,
      }),
    );
    expect(ninStart.status).toBe(201);
    const ninStartBody = await ninStart.json();
    expect(ninStartBody.data.verification).toMatchObject({
      idType: "nin",
      maskedIdentifier: "NIN •••• 6789",
      stage: "awaiting_liveness",
    });
    const ninVerificationId = ninStartBody.data.verification.id as string;
    const ninLiveness = await kycLivenessPOST(
      apiRequest(`/api/v1/kyc/${ninVerificationId}/liveness`, {
        method: "POST",
        body: { image: selfie() },
        cookies: ninUser.cookie,
      }),
      ctx(ninVerificationId),
    );
    expect(ninLiveness.status).toBe(200);
    expect((await ninLiveness.json()).data.verification).toMatchObject({
      status: "approved",
      livenessStatus: "passed",
    });

    const [ninProfile] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, ninUser.user.id));
    expect(ninProfile.kycStatus).toBe("approved");
    await cleanup();
  });
});
