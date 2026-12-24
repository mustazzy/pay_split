import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "better-auth/crypto";
import { desc, eq } from "drizzle-orm";
import {
  POST as adminSignInPOST,
} from "@/app/api/v1/admin/auth/sign-in/route";
import {
  POST as adminForgotPasswordPOST,
} from "@/app/api/v1/admin/auth/forgot-password/route";
import {
  GET as adminProfileGET,
  PATCH as adminProfilePATCH,
} from "@/app/api/v1/admin/profile/route";
import {
  POST as adminPasswordPOST,
} from "@/app/api/v1/admin/profile/password/route";
import { GET as adminMeGET } from "@/app/api/v1/admin/me/route";
import { POST as authPOST } from "@/app/api/auth/[...all]/route";
import * as schema from "@/lib/db/schema";
import { createTestDb } from "./helpers/db";
import {
  apiRequest,
  cookieFrom,
  firstUrl,
  nextTestIp,
  registerVerifiedUser,
  uniqueEmail,
} from "./helpers/auth";
import { captureMail, restoreMailSender } from "./helpers/mail";

const { db, client } = createTestDb();

const ADMIN_PASSWORD = "AdminPass123!";

beforeEach(async () => {
  await db.delete(schema.rateLimits);
  await db.delete(schema.auditLogs);
});

afterAll(async () => {
  await client.end({ timeout: 5 });
});

async function createAdmin(
  overrides: {
    firstName?: string;
    lastName?: string;
    phone?: string;
    emailVerified?: boolean;
  } = {},
) {
  const email = uniqueEmail("admin");
  const userId = crypto.randomUUID();
  await db.insert(schema.users).values({
    id: userId,
    email,
    firstName: overrides.firstName ?? "Ada",
    lastName: overrides.lastName ?? "Admin",
    name: `${overrides.firstName ?? "Ada"} ${overrides.lastName ?? "Admin"}`,
    emailVerified: overrides.emailVerified ?? true,
    role: "admin",
  });
  await db.insert(schema.authAccounts).values({
    id: crypto.randomUUID(),
    accountId: userId,
    providerId: "credential",
    userId,
    password: await hashPassword(ADMIN_PASSWORD),
  });
  await db.insert(schema.userProfiles).values({
    userId,
    phone: overrides.phone ?? "+2348012345678",
    phoneE164: overrides.phone ?? "+2348012345678",
  });
  return { userId, email, password: ADMIN_PASSWORD };
}

function adminSignIn(
  body: unknown,
  options: { ip?: string; rawBody?: string } = {},
) {
  return adminSignInPOST(
    apiRequest("/api/v1/admin/auth/sign-in", {
      method: "POST",
      body: options.rawBody !== undefined ? undefined : body,
      rawBody: options.rawBody,
      headers: { "x-forwarded-for": options.ip ?? nextTestIp() },
    }),
  );
}

function adminForgotPassword(
  body: unknown,
  options: { ip?: string } = {},
) {
  return adminForgotPasswordPOST(
    apiRequest("/api/v1/admin/auth/forgot-password", {
      method: "POST",
      body,
      headers: { "x-forwarded-for": options.ip ?? nextTestIp() },
    }),
  );
}

function adminProfile(
  cookie?: string,
  init: { method?: string; body?: unknown } = {},
) {
  return {
    get: () =>
      adminProfileGET(
        apiRequest("/api/v1/admin/profile", { cookies: cookie }),
      ),
    patch: () =>
      adminProfilePATCH(
        apiRequest("/api/v1/admin/profile", {
          method: "PATCH",
          body: init.body,
          cookies: cookie,
        }),
      ),
  };
}

function adminChangePassword(
  body: unknown,
  cookie?: string,
  ip: string = nextTestIp(),
) {
  return adminPasswordPOST(
    apiRequest("/api/v1/admin/profile/password", {
      method: "POST",
      body,
      cookies: cookie,
      headers: { "x-forwarded-for": ip },
    }),
  );
}

async function signInAdmin(email: string, password: string) {
  const response = await adminSignIn({ email, password });
  expect(response.status).toBe(200);
  return cookieFrom(response);
}

async function latestAudit(action: string) {
  const rows = await db
    .select()
    .from(schema.auditLogs)
    .where(eq(schema.auditLogs.action, action))
    .orderBy(desc(schema.auditLogs.createdAt))
    .limit(1);
  return rows[0];
}

describe("admin sign in", () => {
  it("signs an admin in and exposes the admin session to admin APIs", async () => {
    const admin = await createAdmin();

    const response = await adminSignIn({
      email: admin.email,
      password: admin.password,
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.user).toMatchObject({
      id: admin.userId,
      email: admin.email,
      role: "admin",
    });
    const cookie = cookieFrom(response);
    expect(cookie.length).toBeGreaterThan(0);

    const me = await adminMeGET(
      apiRequest("/api/v1/admin/me", { cookies: cookie }),
    );
    expect(me.status).toBe(200);
    expect((await me.json()).data.user.id).toBe(admin.userId);
  });

  it("rejects customer credentials on the admin sign-in route without issuing a session", async () => {
    const customer = await registerVerifiedUser(db, {
      email: uniqueEmail("customer"),
    });

    const response = await adminSignIn({
      email: customer.email,
      password: customer.password,
    });
    expect(response.status).toBe(401);
    expect(response.headers.getSetCookie()).toHaveLength(0);
    expect((await response.json()).error.code).toBe("INVALID_CREDENTIALS");

    const me = await adminMeGET(
      apiRequest("/api/v1/admin/me", { cookies: customer.cookie }),
    );
    expect(me.status).toBe(403);
  });

  it("rejects unauthenticated and customer sessions on admin profile APIs", async () => {
    const customer = await registerVerifiedUser(db, {
      email: uniqueEmail("customer"),
    });

    expect(
      (await adminProfile().get()).status,
    ).toBe(401);
    expect(
      (await adminProfile(customer.cookie).get()).status,
    ).toBe(403);
    expect(
      (
        await adminProfile(customer.cookie, {
          body: { firstName: "Eve", lastName: "User", phone: "+2348011111111" },
        }).patch()
      ).status,
    ).toBe(403);
  });

  it("validates input, rejects wrong passwords and rate limits repeated attempts", async () => {
    const admin = await createAdmin();

    const invalidJson = await adminSignIn(undefined, { rawBody: "{" });
    expect(invalidJson.status).toBe(400);

    const missing = await adminSignIn({ email: admin.email });
    expect(missing.status).toBe(400);
    expect((await missing.json()).error.fields.password).toBeTruthy();

    const wrongPassword = await adminSignIn({
      email: admin.email,
      password: "NotThePassword1!",
    });
    expect(wrongPassword.status).toBe(401);

    const ip = nextTestIp();
    let limited: Response | undefined;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      limited = await adminSignIn(
        { email: admin.email, password: "NotThePassword1!" },
        { ip },
      );
    }
    expect(limited?.status).toBe(429);
    expect(Number(limited?.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("writes audit logs for admin sign-in successes and failures", async () => {
    const admin = await createAdmin();
    await signInAdmin(admin.email, admin.password);

    const signedIn = await latestAudit("admin.signed_in");
    expect(signedIn).toBeTruthy();
    expect(signedIn?.actorType).toBe("admin");
    expect(signedIn?.actorId).toBe(admin.userId);

    const customer = await registerVerifiedUser(db, {
      email: uniqueEmail("customer"),
    });
    await adminSignIn({
      email: customer.email,
      password: customer.password,
    });

    const failed = await latestAudit("admin.sign_in_failed");
    expect(failed).toBeTruthy();
    expect(failed?.metadata).toMatchObject({ reason: "not_admin" });
  });

  it("refuses an admin whose email is not verified", async () => {
    const admin = await createAdmin({ emailVerified: false });
    const response = await adminSignIn({
      email: admin.email,
      password: admin.password,
    });
    expect(response.status).toBe(401);
  });
});

describe("admin forgot and reset password", () => {
  it("emails a reset link only for admin accounts and completes the reset", async () => {
    const admin = await createAdmin();
    await signInAdmin(admin.email, admin.password);

    const mails = captureMail();
    try {
      const response = await adminForgotPassword({ email: admin.email });
      expect(response.status).toBe(200);
      expect((await response.json()).data.sent).toBe(true);
      expect(mails).toHaveLength(1);

      const resetUrl = new URL(firstUrl(mails[0].text));
      expect(resetUrl.pathname.startsWith("/api/auth/reset-password/")).toBe(
        true,
      );
      const callbackUrl = new URL(
        decodeURIComponent(resetUrl.searchParams.get("callbackURL") ?? ""),
      );
      expect(callbackUrl.pathname).toBe("/admin/reset-password");
      const token = resetUrl.pathname.split("/").pop();
      expect(token).toBeTruthy();

      const resetResponse = await authPOST(
        apiRequest("/api/auth/reset-password", {
          method: "POST",
          body: { newPassword: "NewAdminPass123!", token },
        }),
      );
      expect(resetResponse.status).toBe(200);

      const newPasswordSignIn = await adminSignIn({
        email: admin.email,
        password: "NewAdminPass123!",
      });
      expect(newPasswordSignIn.status).toBe(200);

      const oldPasswordSignIn = await adminSignIn({
        email: admin.email,
        password: admin.password,
      });
      expect(oldPasswordSignIn.status).toBe(401);

      const audit = await latestAudit("admin.password_reset_requested");
      expect(audit?.actorId).toBe(admin.userId);
    } finally {
      restoreMailSender();
    }
  });

  it("does not send a reset email to customer accounts", async () => {
    const customer = await registerVerifiedUser(db, {
      email: uniqueEmail("customer"),
    });
    const mails = captureMail();
    try {
      const response = await adminForgotPassword({ email: customer.email });
      expect(response.status).toBe(200);
      expect((await response.json()).data.sent).toBe(true);
      expect(mails).toHaveLength(0);
    } finally {
      restoreMailSender();
    }
  });

  it("validates the email and rate limits reset requests", async () => {
    const invalid = await adminForgotPassword({ email: "not-an-email" });
    expect(invalid.status).toBe(400);

    const ip = nextTestIp();
    let limited: Response | undefined;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      limited = await adminForgotPassword(
        { email: uniqueEmail("nobody") },
        { ip },
      );
    }
    expect(limited?.status).toBe(429);
  });
});

describe("admin profile and password", () => {
  it("returns and updates the signed-in admin profile with validation and audit logging", async () => {
    const admin = await createAdmin();
    const cookie = await signInAdmin(admin.email, admin.password);

    const getResponse = await adminProfile(cookie).get();
    expect(getResponse.status).toBe(200);
    expect((await getResponse.json()).data.profile).toMatchObject({
      userId: admin.userId,
      firstName: "Ada",
      lastName: "Admin",
      email: admin.email,
      phone: "+2348012345678",
      role: "admin",
    });

    const invalidPhone = await adminProfile(cookie, {
      body: { firstName: "Grace", lastName: "Hopper", phone: "123" },
    }).patch();
    expect(invalidPhone.status).toBe(400);
    expect((await invalidPhone.json()).error.fields.phone).toBeTruthy();

    const blankName = await adminProfile(cookie, {
      body: { firstName: "  ", lastName: "Hopper", phone: "+2348012345678" },
    }).patch();
    expect(blankName.status).toBe(400);

    const saved = await adminProfile(cookie, {
      body: {
        firstName: "Grace",
        lastName: "Hopper",
        phone: "+234 802 345 6789",
      },
    }).patch();
    expect(saved.status).toBe(200);
    expect((await saved.json()).data.profile).toMatchObject({
      firstName: "Grace",
      lastName: "Hopper",
      phone: "+2348023456789",
    });

    const [updated] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, admin.userId));
    expect(updated.firstName).toBe("Grace");
    expect(updated.lastName).toBe("Hopper");
    expect(updated.name).toBe("Grace Hopper");

    const audit = await latestAudit("admin.profile_updated");
    expect(audit?.actorId).toBe(admin.userId);
    expect(audit?.metadata).toMatchObject({
      fields: ["firstName", "lastName", "phone"],
    });
  });

  it("changes the admin password only with the current password and logs the change", async () => {
    const admin = await createAdmin();
    const cookie = await signInAdmin(admin.email, admin.password);

    const wrongCurrent = await adminChangePassword(
      {
        currentPassword: "WrongPassword1!",
        newPassword: "NewAdminPass123!",
        confirmPassword: "NewAdminPass123!",
      },
      cookie,
    );
    expect(wrongCurrent.status).toBe(400);
    expect((await wrongCurrent.json()).error.code).toBe("INVALID_PASSWORD");

    const mismatch = await adminChangePassword(
      {
        currentPassword: admin.password,
        newPassword: "NewAdminPass123!",
        confirmPassword: "DifferentPass123!",
      },
      cookie,
    );
    expect(mismatch.status).toBe(400);

    const short = await adminChangePassword(
      {
        currentPassword: admin.password,
        newPassword: "short",
        confirmPassword: "short",
      },
      cookie,
    );
    expect(short.status).toBe(400);

    const changed = await adminChangePassword(
      {
        currentPassword: admin.password,
        newPassword: "NewAdminPass123!",
        confirmPassword: "NewAdminPass123!",
        revokeOtherSessions: true,
      },
      cookie,
    );
    expect(changed.status).toBe(200);
    expect((await changed.json()).data.changed).toBe(true);

    const audit = await latestAudit("admin.password_changed");
    expect(audit?.actorId).toBe(admin.userId);

    const oldPassword = await adminSignIn({
      email: admin.email,
      password: admin.password,
    });
    expect(oldPassword.status).toBe(401);

    const newPassword = await adminSignIn({
      email: admin.email,
      password: "NewAdminPass123!",
    });
    expect(newPassword.status).toBe(200);
  });

  it("rejects customer sessions on the admin password route", async () => {
    const customer = await registerVerifiedUser(db, {
      email: uniqueEmail("customer"),
    });
    const response = await adminChangePassword(
      {
        currentPassword: customer.password,
        newPassword: "NewPassword123!",
        confirmPassword: "NewPassword123!",
      },
      customer.cookie,
    );
    expect(response.status).toBe(403);
  });
});
