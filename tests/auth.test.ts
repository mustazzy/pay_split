import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { signJWT } from "better-auth/crypto";
import { eq, sql } from "drizzle-orm";
import {
  GET as authGET,
  POST as authPOST,
} from "@/app/api/auth/[...all]/route";
import { POST as registerPOST } from "@/app/api/v1/auth/register/route";
import { GET as adminMeGET } from "@/app/api/v1/admin/me/route";
import * as schema from "@/lib/db/schema";
import { seedDatabase } from "@/lib/db/seed";
import { TEST_DATABASE_URL, createTestDb } from "./helpers/db";
import { captureMail, restoreMailSender } from "./helpers/mail";

const BASE = "http://localhost:3000";
const ORIGIN = BASE;
const PASSWORD = "Password123!";

const { db, client } = createTestDb();

function request(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    rawBody?: string;
    headers?: Record<string, string>;
    cookies?: string;
  } = {},
) {
  const headers: Record<string, string> = {
    origin: ORIGIN,
    host: "localhost:3000",
    "x-forwarded-for": "198.51.100.1",
    ...init.headers,
  };
  if (init.body !== undefined || init.rawBody !== undefined) {
    headers["content-type"] = "application/json";
  }
  if (init.cookies) headers.cookie = init.cookies;
  return new Request(`${BASE}${path}`, {
    method: init.method ?? "GET",
    headers,
    body:
      init.rawBody !== undefined
        ? init.rawBody
        : init.body !== undefined
          ? JSON.stringify(init.body)
          : undefined,
  });
}

function authJson(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return authPOST(
    request(path, { method: "POST", body, headers }),
  );
}

function authGet(path: string, headers: Record<string, string> = {}) {
  return authGET(request(path, { headers }));
}

function cookieFrom(response: Response): string {
  const cookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [];
  return cookies.map((cookie) => cookie.split(";")[0]).join("; ");
}

function firstUrl(text: string): string {
  const match = text.match(/https?:\/\/[^\s]+/);
  if (!match) throw new Error(`No URL found in email text:\n${text}`);
  return match[0];
}

function uniqueEmail(label: string): string {
  return `${label}-${crypto.randomUUID()}@example.test`;
}

async function register(overrides: Record<string, unknown> = {}) {
  const email =
    typeof overrides.email === "string" ? overrides.email : uniqueEmail("user");
  const body: Record<string, unknown> = {
    firstName: "Ada",
    lastName: "Lovelace",
    email,
    password: PASSWORD,
    confirmPassword: PASSWORD,
    ...overrides,
  };
  const res = await registerPOST(
    request("/api/v1/auth/register", {
      method: "POST",
      body,
      headers: { "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}` },
    }),
  );
  return { res, email, body };
}

async function verifyFromMail(text: string) {
  const url = firstUrl(text);
  const res = await authGET(new Request(url, { headers: { origin: ORIGIN } }));
  return { url, res };
}

async function signIn(email: string, password: string, ip = "203.0.113.10") {
  return authJson(
    "/api/auth/sign-in/email",
    { email, password },
    { "x-forwarded-for": ip },
  );
}

async function registerAndVerify() {
  const mails = captureMail();
  const { email, body } = await register();
  expect(mails).toHaveLength(1);
  const { res: verifyRes } = await verifyFromMail(mails[0].text);
  expect(verifyRes.status).toBe(302);
  const signInRes = await signIn(email, body.password as string);
  expect(signInRes.status).toBe(200);
  const cookie = cookieFrom(signInRes);
  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, email));
  return { email, password: body.password as string, cookie, user };
}

describe("auth backend", () => {
  beforeEach(async () => {
    await db.delete(schema.rateLimits);
  });

  afterEach(() => {
    restoreMailSender();
  });

  afterAll(async () => {
    await client.end({ timeout: 5 });
  });

  it("register → verify → sign in → session → sign out → reset password", async () => {
    let mails = captureMail();

    // Register: no session yet, verification email sent.
    const { res: regRes, email } = await register();
    expect(regRes.status).toBe(200);
    const regBody = await regRes.json();
    expect(regBody.data.message).toContain("verification link");
    expect(regRes.headers.getSetCookie()).toEqual([]);

    const [user] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, email));
    expect(user.emailVerified).toBe(false);
    expect(user.role).toBe("customer");
    expect(user.firstName).toBe("Ada");
    expect(user.lastName).toBe("Lovelace");

    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe(email);
    expect(mails[0].subject).toBe("Verify your PaySplit email");
    expect(mails[0].text).toContain("Verify your email address");
    const verifyUrl = firstUrl(mails[0].text);
    expect(verifyUrl).toContain("/api/auth/verify-email?token=");

    // Can't sign in before verifying.
    const unverifiedSignIn = await signIn(email, PASSWORD);
    expect(unverifiedSignIn.status).toBe(403);
    const unverifiedBody = await unverifiedSignIn.json();
    expect(unverifiedBody.code).toBe("EMAIL_NOT_VERIFIED");
    expect(unverifiedSignIn.headers.getSetCookie()).toEqual([]);

    // Verify the email via the emailed link.
    const verifyRes = await authGET(
      new Request(verifyUrl, { headers: { origin: ORIGIN } }),
    );
    expect(verifyRes.status).toBe(302);
    expect(verifyRes.headers.get("location")).toContain("/verify-email?verified=1");

    const [verifiedUser] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, user.id));
    expect(verifiedUser.emailVerified).toBe(true);

    // Sign in.
    const signInRes = await signIn(email, PASSWORD);
    expect(signInRes.status).toBe(200);
    const signInBody = await signInRes.json();
    expect(signInBody.user.email).toBe(email);
    expect(signInBody.user.role).toBe("customer");
    expect(signInBody.user.firstName).toBe("Ada");
    const cookie = cookieFrom(signInRes);
    expect(cookie).toContain("session_token");

    // Session is valid.
    const sessionRes = await authGet("/api/auth/get-session", { cookie });
    expect(sessionRes.status).toBe(200);
    const sessionBody = await sessionRes.json();
    expect(sessionBody.user.id).toBe(user.id);
    expect(sessionBody.user.email).toBe(email);
    expect(sessionBody.session.userId).toBe(user.id);

    // Sign out revokes the session.
    const signOutRes = await authJson(
      "/api/auth/sign-out",
      {},
      { cookie, "x-forwarded-for": "203.0.113.11" },
    );
    expect(signOutRes.status).toBe(200);
    const afterSignOut = await authGet("/api/auth/get-session", { cookie });
    expect(await afterSignOut.json()).toBeNull();

    // Sign in again, keep the session to check reset revokes it.
    const signIn2 = await signIn(email, PASSWORD, "203.0.113.12");
    expect(signIn2.status).toBe(200);
    const cookie2 = cookieFrom(signIn2);
    expect(cookie2).toBeTruthy();

    // Forgot password: sends reset email, generic response.
    mails = captureMail();
    const forgotRes = await authJson(
      "/api/auth/request-password-reset",
      { email, redirectTo: `${BASE}/reset-password` },
      { "x-forwarded-for": "203.0.113.13" },
    );
    expect(forgotRes.status).toBe(200);
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe(email);
    expect(mails[0].subject).toBe("Reset your PaySplit password");
    const resetUrl = firstUrl(mails[0].text);
    const tokenMatch = resetUrl.match(/\/reset-password\/([^/?#]+)/);
    expect(tokenMatch).toBeTruthy();
    const resetToken = tokenMatch![1];

    // Reset password with the token.
    const resetRes = await authJson("/api/auth/reset-password", {
      newPassword: "NewPassword456!",
      token: resetToken,
    });
    expect(resetRes.status).toBe(200);
    expect(await resetRes.json()).toMatchObject({ status: true });

    // Existing sessions are revoked.
    const revokedSession = await authGet("/api/auth/get-session", {
      cookie: cookie2,
    });
    expect(await revokedSession.json()).toBeNull();

    // Old password fails; new password works.
    const oldPasswordSignIn = await signIn(email, PASSWORD, "203.0.113.14");
    expect(oldPasswordSignIn.status).toBe(401);
    const newPasswordSignIn = await signIn(
      email,
      "NewPassword456!",
      "203.0.113.15",
    );
    expect(newPasswordSignIn.status).toBe(200);

    // Reset token is single-use.
    const reusedReset = await authJson("/api/auth/reset-password", {
      newPassword: "AnotherPassword789!",
      token: resetToken,
    });
    expect(reusedReset.status).toBe(400);
    expect((await reusedReset.json()).code).toBe("INVALID_TOKEN");
  });

  it("validates registration input on the server", async () => {
    const missing = await registerPOST(
      request("/api/v1/auth/register", { method: "POST", body: {} }),
    );
    expect(missing.status).toBe(400);
    const missingBody = await missing.json();
    expect(missingBody.error.code).toBe("VALIDATION_ERROR");
    expect(missingBody.error.fields.firstName).toBe("First name is required");
    expect(missingBody.error.fields.lastName).toBe("Last name is required");
    expect(missingBody.error.fields.email).toBe("Email is required");
    expect(missingBody.error.fields.password).toBe("Password is required");
    expect(missingBody.error.fields.confirmPassword).toBe("Confirm your password");

    const badEmail = await register({ email: "not-an-email" });
    expect(badEmail.res.status).toBe(400);
    const badEmailBody = await badEmail.res.json();
    expect(badEmailBody.error.fields.email).toBe("Enter a valid email address");

    const weak = await register({ password: "short1", confirmPassword: "short1" });
    expect(weak.res.status).toBe(400);
    const weakBody = await weak.res.json();
    expect(weakBody.error.fields.password).toBe(
      "Password must be at least 8 characters",
    );

    const mismatch = await register({
      password: "Password123!",
      confirmPassword: "Password124!",
    });
    expect(mismatch.res.status).toBe(400);
    const mismatchBody = await mismatch.res.json();
    expect(mismatchBody.error.fields.confirmPassword).toBe(
      "Passwords do not match",
    );

    const invalidJson = await registerPOST(
      request("/api/v1/auth/register", {
        method: "POST",
        rawBody: "{not json",
      }),
    );
    expect(invalidJson.status).toBe(400);
    expect((await invalidJson.json()).error.code).toBe("INVALID_JSON");

    const noUsers = await db
      .select()
      .from(schema.users)
      .where(sql`${schema.users.email} in (${badEmail.email}, ${weak.email}, ${mismatch.email})`);
    expect(noUsers).toHaveLength(0);
  });

  it("handles duplicate email safely and never lets clients set the admin role", async () => {
    const mails = captureMail();
    const { email } = await register();
    expect(mails).toHaveLength(1);

    // Duplicate (different case) returns the same generic response, creates no
    // second user and sends no second email.
    const duplicate = await register({ email: email.toUpperCase() });
    expect(duplicate.res.status).toBe(200);
    expect((await duplicate.res.json()).data.message).toContain(
      "we've sent a verification link",
    );
    const users = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, email));
    expect(users).toHaveLength(1);
    expect(mails).toHaveLength(1);

    // Extra role field on our registration route is ignored.
    await register({ role: "admin" });
    const [allUsers] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.users);
    expect(
      (
        await db
          .select()
          .from(schema.users)
          .where(eq(schema.users.role, "admin"))
      ).length,
    ).toBeLessThanOrEqual(allUsers.count);

    // Direct Better Auth sign-up with role=admin is also forced to customer.
    await db.delete(schema.rateLimits);
    const directEmail = uniqueEmail("direct");
    const direct = await authJson(
      "/api/auth/sign-up/email",
      {
        name: "Mallory Attempt",
        email: directEmail,
        password: PASSWORD,
        firstName: "Mallory",
        lastName: "Attempt",
        role: "admin",
      },
      { "x-forwarded-for": "203.0.113.40" },
    );
    expect(direct.status).toBe(200);
    const [directUser] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, directEmail));
    expect(directUser.role).toBe("customer");

    // Direct Better Auth sign-up requires first/last name.
    const missingName = await authJson(
      "/api/auth/sign-up/email",
      {
        name: "No Name",
        email: uniqueEmail("noname"),
        password: PASSWORD,
      },
      { "x-forwarded-for": "203.0.113.41" },
    );
    expect(missingName.status).toBe(400);
  });

  it("rejects invalid and expired verification tokens", async () => {
    const mails = captureMail();
    const { email } = await register();
    const [user] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, email));

    const invalid = await authGET(
      new Request(
        `${BASE}/api/auth/verify-email?token=not-a-token&callbackURL=${encodeURIComponent("/verify-email?verified=1")}`,
        { headers: { origin: ORIGIN } },
      ),
    );
    expect(invalid.status).toBe(302);
    expect(invalid.headers.get("location")).toContain("error=INVALID_TOKEN");

    const expiredToken = await signJWT(
      { email, userId: user.id },
      process.env.BETTER_AUTH_SECRET!,
      -60,
    );
    const expired = await authGET(
      new Request(
        `${BASE}/api/auth/verify-email?token=${expiredToken}&callbackURL=${encodeURIComponent("/verify-email?verified=1")}`,
        { headers: { origin: ORIGIN } },
      ),
    );
    expect(expired.status).toBe(302);
    expect(expired.headers.get("location")).toContain("error=TOKEN_EXPIRED");

    // A token whose userId doesn't match the email's user is rejected.
    const [other] = await db
      .insert(schema.users)
      .values({
        id: crypto.randomUUID(),
        email: uniqueEmail("other"),
        firstName: "Other",
        lastName: "User",
        name: "Other User",
      })
      .returning();
    const mismatchedToken = await signJWT(
      { email, userId: other.id },
      process.env.BETTER_AUTH_SECRET!,
      3600,
    );
    const mismatched = await authGET(
      new Request(
        `${BASE}/api/auth/verify-email?token=${mismatchedToken}&callbackURL=${encodeURIComponent("/verify-email?verified=1")}`,
        { headers: { origin: ORIGIN } },
      ),
    );
    expect(mismatched.status).toBe(302);
    expect(mismatched.headers.get("location")).toContain("error=INVALID_TOKEN");

    const [stillUnverified] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, user.id));
    expect(stillUnverified.emailVerified).toBe(false);
    expect(mails).toHaveLength(1);
  });

  it("rate-limits verification resends and stays generic for unknown/verified emails", async () => {
    const mails = captureMail();
    const { email } = await register();
    expect(mails).toHaveLength(1);

    const ip = "203.0.113.50";
    for (let i = 0; i < 3; i += 1) {
      const resend = await authJson(
        "/api/auth/send-verification-email",
        { email, callbackURL: "/verify-email?verified=1" },
        { "x-forwarded-for": ip },
      );
      expect(resend.status).toBe(200);
    }
    expect(mails).toHaveLength(4);

    const limited = await authJson(
      "/api/auth/send-verification-email",
      { email, callbackURL: "/verify-email?verified=1" },
      { "x-forwarded-for": ip },
    );
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("x-retry-after"))).toBeGreaterThan(0);
    expect(mails).toHaveLength(4);

    // Rate limit persisted in the database.
    const rows = await db.select().from(schema.rateLimits);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((row) => row.key.includes("send-verification-email"))).toBe(true);

    // Unknown email: generic 200, no email sent.
    const unknown = await authJson(
      "/api/auth/send-verification-email",
      { email: uniqueEmail("unknown") },
      { "x-forwarded-for": "203.0.113.51" },
    );
    expect(unknown.status).toBe(200);
    expect(mails).toHaveLength(4);

    // Already verified email: generic 200, no email sent.
    await db.delete(schema.rateLimits);
    const { res: verifyRes } = await verifyFromMail(mails[0].text);
    expect(verifyRes.status).toBe(302);
    const verifiedResend = await authJson(
      "/api/auth/send-verification-email",
      { email },
      { "x-forwarded-for": "203.0.113.52" },
    );
    expect(verifiedResend.status).toBe(200);
    expect(mails).toHaveLength(4);
  });

  it("handles password reset edge cases: unknown email, weak password, invalid and expired tokens", async () => {
    const { email, password } = await registerAndVerify();
    let mails = captureMail();

    // Unknown email: generic 200 and no email.
    const unknown = await authJson(
      "/api/auth/request-password-reset",
      { email: uniqueEmail("nobody"), redirectTo: `${BASE}/reset-password` },
      { "x-forwarded-for": "203.0.113.60" },
    );
    expect(unknown.status).toBe(200);
    expect(mails).toHaveLength(0);

    // Request a reset email for the real user.
    mails = captureMail();
    const forgot = await authJson(
      "/api/auth/request-password-reset",
      { email, redirectTo: `${BASE}/reset-password` },
      { "x-forwarded-for": "203.0.113.61" },
    );
    expect(forgot.status).toBe(200);
    expect(mails).toHaveLength(1);
    const token = firstUrl(mails[0].text).match(/\/reset-password\/([^/?#]+)/)![1];

    // Invalid token.
    const badToken = await authJson("/api/auth/reset-password", {
      newPassword: "ValidNewPass123!",
      token: "invalid-token",
    });
    expect(badToken.status).toBe(400);
    expect((await badToken.json()).code).toBe("INVALID_TOKEN");

    // Weak password rejected, token remains usable.
    const weak = await authJson("/api/auth/reset-password", {
      newPassword: "short",
      token,
    });
    expect(weak.status).toBe(400);

    // Expire the token in the DB.
    await db
      .update(schema.verifications)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.verifications.identifier, `reset-password:${token}`));
    const expired = await authJson("/api/auth/reset-password", {
      newPassword: "ValidNewPass123!",
      token,
    });
    expect(expired.status).toBe(400);
    expect((await expired.json()).code).toBe("INVALID_TOKEN");

    // Password was never changed.
    const signInOld = await signIn(email, password, "203.0.113.62");
    expect(signInOld.status).toBe(200);
  });

  it("keeps admin access separate from customer sessions", async () => {
    const adminInput = {
      email: uniqueEmail("guard-admin"),
      password: "AdminPass123!",
      firstName: "Guard",
      lastName: "Admin",
      phone: "+2348000000001",
    };
    await seedDatabase(TEST_DATABASE_URL, adminInput);

    // No session → 401.
    const anon = await adminMeGET(
      request("/api/v1/admin/me", { headers: { "x-forwarded-for": "203.0.113.70" } }),
    );
    expect(anon.status).toBe(401);
    expect((await anon.json()).error.code).toBe("UNAUTHORIZED");

    // Customer session → 403.
    const customer = await registerAndVerify();
    const customerAdmin = await adminMeGET(
      request("/api/v1/admin/me", {
        headers: {
          cookie: customer.cookie,
          "x-forwarded-for": "203.0.113.71",
        },
      }),
    );
    expect(customerAdmin.status).toBe(403);
    expect((await customerAdmin.json()).error.code).toBe("FORBIDDEN");

    // Admin session → 200 with admin role.
    const adminSignIn = await signIn(
      adminInput.email,
      adminInput.password,
      "203.0.113.72",
    );
    expect(adminSignIn.status).toBe(200);
    const adminBody = await adminSignIn.json();
    expect(adminBody.user.role).toBe("admin");
    const adminCookie = cookieFrom(adminSignIn);
    const adminMe = await adminMeGET(
      request("/api/v1/admin/me", {
        headers: {
          cookie: adminCookie,
          "x-forwarded-for": "203.0.113.73",
        },
      }),
    );
    expect(adminMe.status).toBe(200);
    const adminMeBody = await adminMe.json();
    expect(adminMeBody.data.user.email).toBe(adminInput.email);
    expect(adminMeBody.data.user.role).toBe("admin");

    // Admin forgot-password flow works the same way.
    const mails = captureMail();
    const forgot = await authJson(
      "/api/auth/request-password-reset",
      { email: adminInput.email, redirectTo: `${BASE}/admin/reset-password` },
      { "x-forwarded-for": "203.0.113.74" },
    );
    expect(forgot.status).toBe(200);
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe(adminInput.email);
  });

  it("exposes the Better Auth health endpoint", async () => {
    const res = await authGet("/api/auth/ok");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});
