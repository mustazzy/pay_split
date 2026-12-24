import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { GET as profileGET, PATCH as profilePATCH } from "@/app/api/v1/profile/route";
import { POST as kycStartPOST } from "@/app/api/v1/kyc/start/route";
import { GET as kycOverviewGET } from "@/app/api/v1/kyc/route";
import { GET as kycGetGET } from "@/app/api/v1/kyc/[id]/route";
import { POST as kycCodePOST } from "@/app/api/v1/kyc/[id]/code/route";
import { POST as kycResendPOST } from "@/app/api/v1/kyc/[id]/resend-code/route";
import { POST as kycLivenessPOST } from "@/app/api/v1/kyc/[id]/liveness/route";
import { AuthzError } from "@/lib/auth/guards";
import {
  assertResourceOwnership,
  ownsResource,
  requireFinancialSession,
  requireFinancialUser,
  requireOwnedFinancialResource,
  requireOwnedResource,
} from "@/lib/auth/authorization";
import { KycEligibilityError } from "@/lib/kyc/eligibility";
import * as schema from "@/lib/db/schema";
import { createTestDb } from "./helpers/db";
import { apiRequest, registerVerifiedUser } from "./helpers/auth";

const { db, client } = createTestDb();

beforeEach(async () => {
  await db.delete(schema.auditLogs);
  await db.delete(schema.kycVerifications);
  await db.delete(schema.userProfiles);
  await db.delete(schema.rateLimits);
});

afterAll(async () => {
  await client.end({ timeout: 5 });
});

function verificationCtx(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("ownership guards", () => {
  it("accepts the owner and rejects other users or missing rows with 404", async () => {
    expect(ownsResource("user-a", "user-a")).toBe(true);
    expect(ownsResource("user-a", "user-b")).toBe(false);
    expect(() => assertResourceOwnership("user-a", "user-a")).not.toThrow();

    try {
      assertResourceOwnership("user-a", "user-b");
      throw new Error("expected rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(AuthzError);
    }

    try {
      assertResourceOwnership("user-a", "user-b", "Verification not found.");
      throw new Error("expected rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(AuthzError);
      expect(error).toMatchObject({
        status: 404,
        code: "NOT_FOUND",
        message: "Verification not found.",
      });
    }

    await expect(
      requireOwnedResource(async () => ({ userId: "user-a", id: "row-1" }), "user-a"),
    ).resolves.toEqual({ userId: "user-a", id: "row-1" });

    try {
      await requireOwnedResource(
        async () => ({ userId: "user-a", id: "row-1" }),
        "user-b",
        "Resource not found.",
      );
      throw new Error("expected rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(AuthzError);
      expect(error).toMatchObject({ status: 404, code: "NOT_FOUND" });
    }

    await expect(
      requireOwnedResource(async () => null, "user-a"),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    await expect(
      requireOwnedResource(async () => undefined, "user-a"),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
  });

  it("keeps one user's profile and KYC resources private from another user", async () => {
    const alice = await registerVerifiedUser(db, { firstName: "Alice" });
    const bob = await registerVerifiedUser(db, { firstName: "Bob" });

    // Each user can only read and update their own profile through the API.
    const alicePatch = await profilePATCH(
      apiRequest("/api/v1/profile", {
        method: "PATCH",
        cookies: alice.cookie,
        body: { countryCode: "NG", phone: "08011111111" },
      }),
    );
    expect(alicePatch.status).toBe(200);
    const bobPatch = await profilePATCH(
      apiRequest("/api/v1/profile", {
        method: "PATCH",
        cookies: bob.cookie,
        body: { countryCode: "NG", phone: "08022222222" },
      }),
    );
    expect(bobPatch.status).toBe(200);

    const aliceRead = await profileGET(
      apiRequest("/api/v1/profile", { cookies: alice.cookie }),
    );
    expect((await aliceRead.json()).data.profile.phone).toBe("08011111111");
    const bobRead = await profileGET(
      apiRequest("/api/v1/profile", { cookies: bob.cookie }),
    );
    expect((await bobRead.json()).data.profile.phone).toBe("08022222222");

    // Alice's write does not mutate Bob's row, even when the body tries to
    // spoof another userId; the session user id always wins.
    const aliceUpdate = await profilePATCH(
      apiRequest("/api/v1/profile", {
        method: "PATCH",
        cookies: alice.cookie,
        body: {
          userId: bob.user.id,
          countryCode: "NG",
          phone: "08033333333",
        },
      }),
    );
    expect(aliceUpdate.status).toBe(200);
    expect((await aliceUpdate.json()).data.profile.phone).toBe("08033333333");
    const [bobProfile] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, bob.user.id));
    expect(bobProfile.phone).toBe("08022222222");
    const [aliceProfile] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, alice.user.id));
    expect(aliceProfile.phone).toBe("08033333333");

    // Start Alice's KYC, then attempt reads/writes with Bob's session.
    const startAlice = await kycStartPOST(
      apiRequest("/api/v1/kyc/start", {
        method: "POST",
        cookies: alice.cookie,
        body: { idType: "bvn", identifier: "22222222222" },
      }),
    );
    expect(startAlice.status).toBe(201);
    const verificationId = (await startAlice.json()).data.verification
      .id as string;

    // KYC overview is scoped to the session user's own latest attempt.
    const aliceOverview = await kycOverviewGET(
      apiRequest("/api/v1/kyc", { cookies: alice.cookie }),
    );
    expect(aliceOverview.status).toBe(200);
    expect((await aliceOverview.json()).data.kyc.verification.id).toBe(
      verificationId,
    );
    const bobOverview = await kycOverviewGET(
      apiRequest("/api/v1/kyc", { cookies: bob.cookie }),
    );
    expect(bobOverview.status).toBe(200);
    expect((await bobOverview.json()).data.kyc.verification).toBeNull();

    const bobReadKyc = await kycGetGET(
      apiRequest(`/api/v1/kyc/${verificationId}`, { cookies: bob.cookie }),
      verificationCtx(verificationId),
    );
    expect(bobReadKyc.status).toBe(404);
    expect((await bobReadKyc.json()).error.code).toBe("NOT_FOUND");

    for (const response of await Promise.all([
      kycCodePOST(
        apiRequest(`/api/v1/kyc/${verificationId}/code`, {
          method: "POST",
          cookies: bob.cookie,
          body: { code: "1234" },
        }),
        verificationCtx(verificationId),
      ),
      kycResendPOST(
        apiRequest(`/api/v1/kyc/${verificationId}/resend-code`, {
          method: "POST",
          cookies: bob.cookie,
        }),
        verificationCtx(verificationId),
      ),
      kycLivenessPOST(
        apiRequest(`/api/v1/kyc/${verificationId}/liveness`, {
          method: "POST",
          cookies: bob.cookie,
          body: { image: Buffer.from("selfie-image-ok-1234").toString("base64") },
        }),
        verificationCtx(verificationId),
      ),
    ])) {
      expect(response.status).toBe(404);
    }

    // The reusable guard can also protect a row loaded without an owner filter.
    const [aliceKyc] = await db
      .select()
      .from(schema.kycVerifications)
      .where(eq(schema.kycVerifications.id, verificationId));
    await expect(
      requireOwnedResource(
        async () => aliceKyc,
        bob.user.id,
        "Verification not found.",
      ),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    await expect(
      requireOwnedResource(
        async () => aliceKyc,
        alice.user.id,
        "Verification not found.",
      ),
    ).resolves.toMatchObject({ id: verificationId, userId: alice.user.id });
  });
});

describe("financial eligibility guard", () => {
  it("combines authentication and approved KYC for restricted actions", async () => {
    const user = await registerVerifiedUser(db, { firstName: "Ada" });
    const request = (cookie?: string) =>
      apiRequest("/api/v1/restricted-action", {
        method: "POST",
        cookies: cookie,
      });

    await expect(requireFinancialSession(request())).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHORIZED",
    });

    await expect(
      requireFinancialSession(request(user.cookie)),
    ).rejects.toBeInstanceOf(KycEligibilityError);
    await expect(
      requireFinancialUser(user.user.id),
    ).rejects.toMatchObject({ status: 403, code: "KYC_NOT_APPROVED" });

    await db.insert(schema.userProfiles).values({
      userId: user.user.id,
      countryCode: "NG",
      phone: "08012345678",
      phoneE164: "+2348012345678",
      kycStatus: "approved",
    });

    const allowed = await requireFinancialSession(request(user.cookie));
    expect(allowed.session.user.id).toBe(user.user.id);
    expect(allowed.eligibility).toEqual({
      eligible: true,
      kycStatus: "approved",
      reason: null,
      message: null,
      nextStep: null,
    });
    await expect(requireFinancialUser(user.user.id)).resolves.toMatchObject({
      eligible: true,
      kycStatus: "approved",
    });

    // Another verified user with no approved KYC remains blocked.
    const other = await registerVerifiedUser(db, { firstName: "Grace" });
    await expect(
      requireFinancialSession(request(other.cookie)),
    ).rejects.toMatchObject({ status: 403, code: "KYC_NOT_APPROVED" });
  });

  it("guards an owned financial resource with session, KYC and ownership", async () => {
    const owner = await registerVerifiedUser(db, { firstName: "Ada" });
    const other = await registerVerifiedUser(db, { firstName: "Grace" });
    const rows = [
      { id: "rule-1", userId: owner.user.id },
      { id: "rule-2", userId: other.user.id },
    ];
    const loaderCalls: string[] = [];
    const loader = async (userId: string) => {
      loaderCalls.push(userId);
      return rows.find((row) => row.userId === userId) ?? null;
    };

    const request = (cookie?: string) =>
      apiRequest("/api/v1/restricted-resource/rule-1", {
        method: "POST",
        cookies: cookie,
      });

    await expect(
      requireOwnedFinancialResource(request(), loader),
    ).rejects.toMatchObject({ status: 401, code: "UNAUTHORIZED" });

    await expect(
      requireOwnedFinancialResource(request(owner.cookie), loader),
    ).rejects.toMatchObject({ status: 403, code: "KYC_NOT_APPROVED" });

    await db.insert(schema.userProfiles).values({
      userId: owner.user.id,
      countryCode: "NG",
      phone: "08012345678",
      phoneE164: "+2348012345678",
      kycStatus: "approved",
    });

    const allowed = await requireOwnedFinancialResource(
      request(owner.cookie),
      loader,
    );
    expect(allowed.resource).toEqual({ id: "rule-1", userId: owner.user.id });
    expect(allowed.eligibility.eligible).toBe(true);
    expect(loaderCalls.at(-1)).toBe(owner.user.id);

    // A row belonging to another user is rejected even if the loader leaks it.
    await expect(
      requireOwnedFinancialResource(request(owner.cookie), async () => rows[1]),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });

    // A missing row is indistinguishable from another user's row.
    await expect(
      requireOwnedFinancialResource(request(owner.cookie), async () => null),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
  });
});
