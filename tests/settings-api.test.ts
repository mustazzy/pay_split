import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  GET as notificationsGET,
  PATCH as notificationsPATCH,
} from "@/app/api/v1/profile/notifications/route";
import { PATCH as profilePATCH } from "@/app/api/v1/profile/route";
import { POST as passwordPOST } from "@/app/api/v1/profile/password/route";
import { GET as authGET } from "@/app/api/auth/[...all]/route";
import * as schema from "@/lib/db/schema";
import { createTestDb } from "./helpers/db";
import {
  apiRequest,
  cookieFrom,
  nextTestIp,
  registerVerifiedUser,
  signInUser,
  TEST_PASSWORD,
  type VerifiedUser,
} from "./helpers/auth";
import { restoreMailSender } from "./helpers/mail";

const { db, client } = createTestDb();

let user: VerifiedUser;

function getNotifications(cookie?: string) {
  return notificationsGET(
    apiRequest("/api/v1/profile/notifications", { cookies: cookie }),
  );
}

function patchNotifications(
  body: unknown,
  cookie?: string,
  extra: { rawBody?: string } = {},
) {
  return notificationsPATCH(
    apiRequest("/api/v1/profile/notifications", {
      method: "PATCH",
      body: extra.rawBody !== undefined ? undefined : body,
      rawBody: extra.rawBody,
      cookies: cookie,
    }),
  );
}

function patchProfile(body: unknown, cookie?: string) {
  return profilePATCH(
    apiRequest("/api/v1/profile", {
      method: "PATCH",
      body,
      cookies: cookie,
    }),
  );
}

function changePassword(
  body: unknown,
  cookie?: string,
  extra: { rawBody?: string; ip?: string } = {},
) {
  return passwordPOST(
    apiRequest("/api/v1/profile/password", {
      method: "POST",
      body: extra.rawBody !== undefined ? undefined : body,
      rawBody: extra.rawBody,
      cookies: cookie,
      headers: { "x-forwarded-for": extra.ip ?? nextTestIp() },
    }),
  );
}

async function getSession(cookie: string) {
  const response = await authGET(
    apiRequest("/api/auth/get-session", { cookies: cookie }),
  );
  return { status: response.status, body: await response.json() };
}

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

describe("notification preferences API", () => {
  it("rejects unauthenticated reads and writes", async () => {
    const getRes = await getNotifications();
    expect(getRes.status).toBe(401);
    expect((await getRes.json()).error).toMatchObject({
      code: "UNAUTHORIZED",
      message: "Sign in to continue.",
    });

    const patchRes = await patchNotifications(
      {
        notifySalaryReceived: false,
        notifySplitSummary: false,
        notifyReceipts: false,
      },
      undefined,
    );
    expect(patchRes.status).toBe(401);

    const rows = await db.select().from(schema.userProfiles);
    expect(rows).toHaveLength(0);
  });

  it("returns the default preferences before a profile row exists", async () => {
    const res = await getNotifications(user.cookie);
    expect(res.status).toBe(200);
    expect((await res.json()).data.profile).toMatchObject({
      notifySalaryReceived: true,
      notifySplitSummary: true,
      notifyReceipts: true,
    });
  });

  it("rejects invalid JSON, missing fields and non-boolean values", async () => {
    const badJson = await patchNotifications(null, user.cookie, {
      rawBody: "{nope",
    });
    expect(badJson.status).toBe(400);
    expect((await badJson.json()).error.code).toBe("INVALID_JSON");

    const missing = await patchNotifications({}, user.cookie);
    expect(missing.status).toBe(400);
    const missingBody = await missing.json();
    expect(missingBody.error.code).toBe("VALIDATION_ERROR");
    expect(missingBody.error.fields).toEqual({
      notifySalaryReceived: "Choose whether to receive this email",
      notifySplitSummary: "Choose whether to receive this email",
      notifyReceipts: "Choose whether to receive this email",
    });

    const wrongTypes = await patchNotifications(
      {
        notifySalaryReceived: "false",
        notifySplitSummary: 1,
        notifyReceipts: null,
      },
      user.cookie,
    );
    expect(wrongTypes.status).toBe(400);
    const wrongTypesBody = await wrongTypes.json();
    expect(Object.keys(wrongTypesBody.error.fields).sort()).toEqual([
      "notifyReceipts",
      "notifySalaryReceived",
      "notifySplitSummary",
    ]);

    const rows = await db.select().from(schema.userProfiles);
    expect(rows).toHaveLength(0);
  });

  it("saves preferences while preserving profile details and KYC status", async () => {
    const saved = await patchProfile(
      { countryCode: "NG", phone: "08012345678" },
      user.cookie,
    );
    expect(saved.status).toBe(200);

    await db
      .update(schema.userProfiles)
      .set({ kycStatus: "approved", expectedSalaryDay: 25 })
      .where(eq(schema.userProfiles.userId, user.user.id));

    const res = await patchNotifications(
      {
        notifySalaryReceived: false,
        notifySplitSummary: true,
        notifyReceipts: false,
      },
      user.cookie,
    );
    expect(res.status).toBe(200);
    expect((await res.json()).data.profile).toMatchObject({
      countryCode: "NG",
      countryName: "Nigeria",
      phone: "08012345678",
      phoneE164: "+2348012345678",
      expectedSalaryDay: 25,
      kycStatus: "approved",
      complete: true,
      notifySalaryReceived: false,
      notifySplitSummary: true,
      notifyReceipts: false,
    });

    const rows = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      countryCode: "NG",
      phoneE164: "+2348012345678",
      expectedSalaryDay: 25,
      kycStatus: "approved",
      notifySalaryReceived: false,
      notifySplitSummary: true,
      notifyReceipts: false,
    });

    const audit = await db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.actorId, user.user.id),
          eq(schema.auditLogs.action, "profile.notification_preferences_updated"),
        ),
      );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorType: "user",
      entityType: "user_profile",
      entityId: user.user.id,
      metadata: {
        notifySalaryReceived: false,
        notifySplitSummary: true,
        notifyReceipts: false,
      },
    });
  });

  it("creates a profile row for preference-only users and updates it in place", async () => {
    const first = await patchNotifications(
      {
        notifySalaryReceived: false,
        notifySplitSummary: false,
        notifyReceipts: false,
      },
      user.cookie,
    );
    expect(first.status).toBe(200);
    expect((await first.json()).data.profile).toMatchObject({
      countryCode: null,
      phoneE164: null,
      complete: false,
      kycStatus: "not_started",
      notifySalaryReceived: false,
      notifySplitSummary: false,
      notifyReceipts: false,
    });

    const second = await patchNotifications(
      {
        notifySalaryReceived: true,
        notifySplitSummary: false,
        notifyReceipts: true,
      },
      user.cookie,
    );
    expect(second.status).toBe(200);
    expect((await second.json()).data.profile).toMatchObject({
      notifySalaryReceived: true,
      notifySplitSummary: false,
      notifyReceipts: true,
    });

    const rows = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(rows).toHaveLength(1);
  });

  it("keeps one customer's preferences private from another customer", async () => {
    const other = await registerVerifiedUser(db, { firstName: "Grace" });

    const update = await patchNotifications(
      {
        notifySalaryReceived: false,
        notifySplitSummary: false,
        notifyReceipts: false,
      },
      user.cookie,
    );
    expect(update.status).toBe(200);

    const otherRes = await getNotifications(other.cookie);
    expect(otherRes.status).toBe(200);
    expect((await otherRes.json()).data.profile).toMatchObject({
      notifySalaryReceived: true,
      notifySplitSummary: true,
      notifyReceipts: true,
    });

    const mine = await getNotifications(user.cookie);
    expect((await mine.json()).data.profile.notifyReceipts).toBe(false);
  });
});

describe("password change API", () => {
  it("rejects unauthenticated requests", async () => {
    const res = await changePassword({
      currentPassword: TEST_PASSWORD,
      newPassword: "NewPassword456!",
      confirmPassword: "NewPassword456!",
    });
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHORIZED");
  });

  it("validates the password fields before calling Better Auth", async () => {
    const badJson = await changePassword(null, user.cookie, {
      rawBody: "{nope",
    });
    expect(badJson.status).toBe(400);
    expect((await badJson.json()).error.code).toBe("INVALID_JSON");

    const missing = await changePassword({}, user.cookie);
    expect(missing.status).toBe(400);
    const missingBody = await missing.json();
    expect(missingBody.error.code).toBe("VALIDATION_ERROR");
    expect(missingBody.error.fields).toEqual({
      currentPassword: "Current password is required",
      newPassword: "New password is required",
      confirmPassword: "Confirm your new password",
    });

    const weak = await changePassword(
      {
        currentPassword: TEST_PASSWORD,
        newPassword: "short1",
        confirmPassword: "short1",
      },
      user.cookie,
    );
    expect(weak.status).toBe(400);
    expect((await weak.json()).error.fields).toEqual({
      newPassword: "Password must be at least 8 characters",
    });

    const mismatch = await changePassword(
      {
        currentPassword: TEST_PASSWORD,
        newPassword: "NewPassword456!",
        confirmPassword: "NewPassword457!",
      },
      user.cookie,
    );
    expect(mismatch.status).toBe(400);
    expect((await mismatch.json()).error.fields).toEqual({
      confirmPassword: "Passwords do not match",
    });

    const audit = await db.select().from(schema.auditLogs);
    expect(audit).toHaveLength(0);
  });

  it("rejects an incorrect current password without changing the password", async () => {
    const res = await changePassword(
      {
        currentPassword: "WrongPassword123!",
        newPassword: "NewPassword456!",
        confirmPassword: "NewPassword456!",
      },
      user.cookie,
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatchObject({
      code: "INVALID_PASSWORD",
      message: "Current password is incorrect.",
      fields: { currentPassword: "Current password is incorrect" },
    });

    const oldPassword = await signInUser(user.email, TEST_PASSWORD);
    expect(oldPassword.status).toBe(200);
    const newPassword = await signInUser(user.email, "NewPassword456!");
    expect(newPassword.status).toBe(401);

    const audit = await db.select().from(schema.auditLogs);
    expect(audit).toHaveLength(0);
  });

  it("changes the password, revokes other sessions, and returns a fresh session cookie", async () => {
    const secondSignIn = await signInUser(user.email, TEST_PASSWORD);
    expect(secondSignIn.status).toBe(200);
    const secondCookie = cookieFrom(secondSignIn);
    expect(secondCookie).toContain("session_token");

    const res = await changePassword(
      {
        currentPassword: TEST_PASSWORD,
        newPassword: "NewPassword456!",
        confirmPassword: "NewPassword456!",
        revokeOtherSessions: true,
      },
      user.cookie,
    );
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({
      changed: true,
      otherSessionsRevoked: true,
    });

    const freshCookie = cookieFrom(res);
    expect(freshCookie).toContain("session_token");

    // Both the old current session and the other device are signed out.
    expect((await getSession(user.cookie)).body).toBeNull();
    expect((await getSession(secondCookie)).body).toBeNull();
    const freshSession = await getSession(freshCookie);
    expect(freshSession.body.user.id).toBe(user.user.id);

    const oldPassword = await signInUser(user.email, TEST_PASSWORD);
    expect(oldPassword.status).toBe(401);
    const newPassword = await signInUser(user.email, "NewPassword456!");
    expect(newPassword.status).toBe(200);

    const audit = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.action, "profile.password_changed"));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorType: "user",
      actorId: user.user.id,
      entityType: "user",
      entityId: user.user.id,
      metadata: { otherSessionsRevoked: true },
    });
    const serialized = JSON.stringify(audit[0]);
    expect(serialized).not.toContain(TEST_PASSWORD);
    expect(serialized).not.toContain("NewPassword456!");
  });

  it("keeps other sessions signed in when the user opts out of revoking them", async () => {
    const secondSignIn = await signInUser(user.email, TEST_PASSWORD);
    expect(secondSignIn.status).toBe(200);
    const secondCookie = cookieFrom(secondSignIn);

    const res = await changePassword(
      {
        currentPassword: TEST_PASSWORD,
        newPassword: "NewPassword456!",
        confirmPassword: "NewPassword456!",
        revokeOtherSessions: false,
      },
      user.cookie,
    );
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({
      changed: true,
      otherSessionsRevoked: false,
    });

    expect((await getSession(user.cookie)).body.user.id).toBe(user.user.id);
    expect((await getSession(secondCookie)).body.user.id).toBe(user.user.id);

    const oldPassword = await signInUser(user.email, TEST_PASSWORD);
    expect(oldPassword.status).toBe(401);
    const newPassword = await signInUser(user.email, "NewPassword456!");
    expect(newPassword.status).toBe(200);

    const audit = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.action, "profile.password_changed"));
    expect(audit[0].metadata).toEqual({ otherSessionsRevoked: false });
  });

  it("rate limits repeated password change attempts per user", async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await changePassword(
        {
          currentPassword: "WrongPassword123!",
          newPassword: "NewPassword456!",
          confirmPassword: "NewPassword456!",
        },
        user.cookie,
      );
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("INVALID_PASSWORD");
    }

    const blocked = await changePassword(
      {
        currentPassword: TEST_PASSWORD,
        newPassword: "NewPassword456!",
        confirmPassword: "NewPassword456!",
      },
      user.cookie,
    );
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error).toMatchObject({
      code: "RATE_LIMITED",
      message:
        "Too many password attempts. Please wait a moment and try again.",
    });
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);

    const oldPassword = await signInUser(user.email, TEST_PASSWORD);
    expect(oldPassword.status).toBe(200);

    const rows = await db
      .select()
      .from(schema.rateLimits)
      .where(eq(schema.rateLimits.key, `profile:password:${user.user.id}`));
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(6);
  });

  it("maps Better Auth credential errors to clear API responses", async () => {
    // Remove the credential account while keeping the session, mimicking an
    // account that has no password set.
    await db
      .delete(schema.authAccounts)
      .where(eq(schema.authAccounts.userId, user.user.id));

    const res = await changePassword(
      {
        currentPassword: TEST_PASSWORD,
        newPassword: "NewPassword456!",
        confirmPassword: "NewPassword456!",
      },
      user.cookie,
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatchObject({
      code: "CREDENTIAL_ACCOUNT_NOT_FOUND",
      message: "No password is set for this account.",
    });

    const authAccounts = await db
      .select()
      .from(schema.authAccounts)
      .where(eq(schema.authAccounts.userId, user.user.id));
    expect(authAccounts).toHaveLength(0);
  });
});
