import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  GET as profileGET,
  PATCH as profilePATCH,
} from "@/app/api/v1/profile/route";
import * as schema from "@/lib/db/schema";
import { createTestDb } from "./helpers/db";
import {
  apiRequest,
  registerVerifiedUser,
  type VerifiedUser,
} from "./helpers/auth";
import { restoreMailSender } from "./helpers/mail";

const { db, client } = createTestDb();

function getProfile(cookie?: string) {
  return profileGET(
    apiRequest("/api/v1/profile", { cookies: cookie }),
  );
}

function patchProfile(
  body: unknown,
  cookie?: string,
  extra: { rawBody?: string } = {},
) {
  return profilePATCH(
    apiRequest("/api/v1/profile", {
      method: "PATCH",
      body: extra.rawBody !== undefined ? undefined : body,
      rawBody: extra.rawBody,
      cookies: cookie,
    }),
  );
}

let user: VerifiedUser;

beforeEach(async () => {
  await db.delete(schema.auditLogs);
  await db.delete(schema.userProfiles);
  await db.delete(schema.rateLimits);
  user = await registerVerifiedUser(db);
});

afterEach(() => {
  restoreMailSender();
});

afterAll(async () => {
  await client.end({ timeout: 5 });
});

describe("profile API", () => {
  it("rejects unauthenticated reads and writes", async () => {
    const getRes = await getProfile();
    expect(getRes.status).toBe(401);
    const getBody = await getRes.json();
    expect(getBody.error).toMatchObject({
      code: "UNAUTHORIZED",
      message: "Sign in to continue.",
    });

    const patchRes = await patchProfile({ countryCode: "NG", phone: "08012345678" });
    expect(patchRes.status).toBe(401);
    const [rows] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(rows).toBeUndefined();
  });

  it("returns an incomplete default profile before setup", async () => {
    const res = await getProfile(user.cookie);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.profile).toEqual({
      countryCode: null,
      countryName: null,
      phone: null,
      phoneE164: null,
      expectedSalaryDay: null,
      nextExpectedSalaryDate: null,
      kycStatus: "not_started",
      notifySalaryReceived: true,
      notifySplitSummary: true,
      notifyReceipts: true,
      complete: false,
    });
  });

  it("rejects invalid JSON, missing fields and unsupported countries", async () => {
    const badJson = await patchProfile(null, user.cookie, { rawBody: "{nope" });
    expect(badJson.status).toBe(400);
    expect((await badJson.json()).error.code).toBe("INVALID_JSON");

    const missing = await patchProfile({}, user.cookie);
    expect(missing.status).toBe(400);
    const missingBody = await missing.json();
    expect(missingBody.error.code).toBe("VALIDATION_ERROR");
    expect(missingBody.error.fields).toEqual({
      countryCode: "Select your country",
      phone: "Phone number is required",
    });

    const unsupported = await patchProfile(
      { countryCode: "XX", phone: "08012345678" },
      user.cookie,
    );
    expect(unsupported.status).toBe(400);
    const unsupportedBody = await unsupported.json();
    expect(unsupportedBody.error.fields.countryCode).toBe(
      "Select a supported country",
    );

    const [rows] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(rows).toBeUndefined();
  });

  it("rejects an invalid phone number for the selected country and saves nothing", async () => {
    const tooShort = await patchProfile(
      { countryCode: "NG", phone: "12345" },
      user.cookie,
    );
    expect(tooShort.status).toBe(400);
    const tooShortBody = await tooShort.json();
    expect(tooShortBody.error).toMatchObject({
      code: "VALIDATION_ERROR",
      message: "Please check the highlighted fields.",
    });
    expect(tooShortBody.error.fields.phone).toContain(
      "valid Nigeria phone number",
    );

    const foreign = await patchProfile(
      { countryCode: "NG", phone: "+447911123456" },
      user.cookie,
    );
    expect(foreign.status).toBe(400);
    expect((await foreign.json()).error.fields.phone).toContain(
      "valid Nigeria phone number",
    );

    const [rows] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(rows).toBeUndefined();

    const getRes = await getProfile(user.cookie);
    expect((await getRes.json()).data.profile.complete).toBe(false);
  });

  it("saves a valid profile, normalises the phone, and reads it back", async () => {
    const res = await patchProfile(
      { countryCode: "ng", phone: " 0801 234 5678 " },
      user.cookie,
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.profile).toMatchObject({
      countryCode: "NG",
      countryName: "Nigeria",
      phone: "0801 234 5678",
      phoneE164: "+2348012345678",
      complete: true,
      kycStatus: "not_started",
    });

    const getRes = await getProfile(user.cookie);
    expect(getRes.status).toBe(200);
    expect((await getRes.json()).data.profile).toEqual(body.data.profile);

    const [row] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(row).toMatchObject({
      userId: user.user.id,
      countryCode: "NG",
      phone: "0801 234 5678",
      phoneE164: "+2348012345678",
    });

    const audit = await db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.actorId, user.user.id),
          eq(schema.auditLogs.action, "profile.updated"),
        ),
      );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorType: "user",
      entityType: "user_profile",
      entityId: user.user.id,
      metadata: { countryCode: "NG" },
    });
    expect(JSON.stringify(audit[0].metadata)).not.toContain("0801");
  });

  it("updates an existing profile without clobbering KYC status or preferences", async () => {
    const first = await patchProfile(
      { countryCode: "NG", phone: "08012345678" },
      user.cookie,
    );
    expect(first.status).toBe(200);

    await db
      .update(schema.userProfiles)
      .set({
        kycStatus: "approved",
        expectedSalaryDay: 25,
        notifyReceipts: false,
      })
      .where(eq(schema.userProfiles.userId, user.user.id));

    const second = await patchProfile(
      { countryCode: "GH", phone: "024 123 4567" },
      user.cookie,
    );
    expect(second.status).toBe(200);
    const body = await second.json();
    expect(body.data.profile).toMatchObject({
      countryCode: "GH",
      countryName: "Ghana",
      phone: "024 123 4567",
      phoneE164: "+233241234567",
      kycStatus: "approved",
      expectedSalaryDay: 25,
      notifyReceipts: false,
      complete: true,
    });

    const rows = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].phoneE164).toBe("+233241234567");
  });

  it("keeps each customer's profile private", async () => {
    const other = await registerVerifiedUser(db, { firstName: "Grace" });

    const save = await patchProfile(
      { countryCode: "NG", phone: "08012345678" },
      user.cookie,
    );
    expect(save.status).toBe(200);

    const otherGet = await getProfile(other.cookie);
    expect(otherGet.status).toBe(200);
    expect((await otherGet.json()).data.profile).toMatchObject({
      countryCode: null,
      phoneE164: null,
      complete: false,
    });

    const otherSave = await patchProfile(
      { countryCode: "KE", phone: "0712 345 678" },
      other.cookie,
    );
    expect(otherSave.status).toBe(200);

    const mine = await getProfile(user.cookie);
    const mineBody = await mine.json();
    expect(mineBody.data.profile.countryCode).toBe("NG");
    expect(mineBody.data.profile.phoneE164).toBe("+2348012345678");
  });
});
