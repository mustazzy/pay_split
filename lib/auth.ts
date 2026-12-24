import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { env } from "@/lib/env";
import { sendMail } from "@/lib/mailer";
import {
  passwordResetEmail,
  verificationEmail,
} from "@/lib/auth/email-templates";

function firstNameOf(user: object): string {
  const firstName = (user as { firstName?: unknown }).firstName;
  return typeof firstName === "string" && firstName.length > 0
    ? firstName
    : "there";
}

function buildAuth() {
  return betterAuth({
    appName: "PaySplit",
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: {
        user: schema.users,
        session: schema.sessions,
        account: schema.authAccounts,
        verification: schema.verifications,
        rateLimit: schema.rateLimits,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      requireEmailVerification: true,
      // No session until the email address is verified.
      autoSignIn: false,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        const mail = passwordResetEmail({
          firstName: firstNameOf(user),
          url,
        });
        await sendMail({ to: user.email, ...mail });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      expiresIn: 60 * 60,
      sendVerificationEmail: async ({ user, url }) => {
        const mail = verificationEmail({
          firstName: firstNameOf(user),
          url,
        });
        await sendMail({ to: user.email, ...mail });
      },
    },
    user: {
      additionalFields: {
        firstName: { type: "string", required: true, input: true },
        lastName: { type: "string", required: true, input: true },
        // Never settable by clients; defaults to customer on every sign-up.
        role: {
          type: "string",
          required: false,
          defaultValue: "customer",
          input: false,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        // Verification resends: max 3 per minute per IP (also Better Auth's default).
        "/send-verification-email": { window: 60, max: 3 },
        "/request-password-reset": { window: 60, max: 3 },
        "/sign-in/email": { window: 10, max: 10 },
      },
    },
    trustedOrigins: Array.from(new Set([env.APP_URL, env.BETTER_AUTH_URL])),
  });
}

export const auth = buildAuth();

export type Auth = typeof auth;
export type AuthSession = NonNullable<
  Awaited<ReturnType<typeof auth.api.getSession>>
>;
