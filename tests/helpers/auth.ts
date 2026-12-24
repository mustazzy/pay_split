import { expect } from "vitest";
import { eq } from "drizzle-orm";
import {
  GET as authGET,
  POST as authPOST,
} from "@/app/api/auth/[...all]/route";
import { POST as registerPOST } from "@/app/api/v1/auth/register/route";
import type { Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { captureMail, restoreMailSender } from "./mail";

export const TEST_BASE_URL = "http://localhost:3000";
export const TEST_ORIGIN = TEST_BASE_URL;
export const TEST_PASSWORD = "Password123!";

let ipCounter = Math.floor(Math.random() * 128) * 256;

/** Unique client IP per call so DB-backed auth rate limits don't bleed across cases. */
export function nextTestIp(): string {
  ipCounter += 1;
  const a = 100 + ((ipCounter >> 16) & 63);
  const b = (ipCounter >> 8) & 255;
  const c = ipCounter & 255;
  return `10.${a}.${b}.${c}`;
}

export function apiRequest(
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
    origin: TEST_ORIGIN,
    host: "localhost:3000",
    ...init.headers,
  };
  if (init.body !== undefined || init.rawBody !== undefined) {
    headers["content-type"] = "application/json";
  }
  if (init.cookies) headers.cookie = init.cookies;
  return new Request(`${TEST_BASE_URL}${path}`, {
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

export function cookieFrom(response: Response): string {
  const cookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [];
  return cookies.map((cookie) => cookie.split(";")[0]).join("; ");
}

export function firstUrl(text: string): string {
  const match = text.match(/https?:\/\/[^\s]+/);
  if (!match) throw new Error(`No URL found in email text:\n${text}`);
  return match[0];
}

export function uniqueEmail(label: string): string {
  return `${label}-${crypto.randomUUID()}@example.test`;
}

export async function signInUser(
  email: string,
  password: string = TEST_PASSWORD,
  ip: string = nextTestIp(),
): Promise<Response> {
  return authPOST(
    apiRequest("/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password },
      headers: { "x-forwarded-for": ip },
    }),
  );
}

export interface VerifiedUser {
  email: string;
  password: string;
  cookie: string;
  user: typeof schema.users.$inferSelect;
}

export async function registerVerifiedUser(
  db: Database,
  options: {
    firstName?: string;
    lastName?: string;
    email?: string;
    password?: string;
  } = {},
): Promise<VerifiedUser> {
  const email = options.email ?? uniqueEmail("user");
  const password = options.password ?? TEST_PASSWORD;
  const mails = captureMail();
  try {
    const registerRes = await registerPOST(
      apiRequest("/api/v1/auth/register", {
        method: "POST",
        body: {
          firstName: options.firstName ?? "Ada",
          lastName: options.lastName ?? "Lovelace",
          email,
          password,
          confirmPassword: password,
        },
        headers: { "x-forwarded-for": nextTestIp() },
      }),
    );
    expect(registerRes.status).toBe(200);
    expect(mails).toHaveLength(1);
    const verifyRes = await authGET(
      new Request(firstUrl(mails[0].text), {
        headers: { origin: TEST_ORIGIN, host: "localhost:3000" },
      }),
    );
    expect(verifyRes.status).toBe(302);
  } finally {
    restoreMailSender();
  }

  const signInRes = await signInUser(email, password);
  expect(signInRes.status).toBe(200);
  const cookie = cookieFrom(signInRes);
  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, email));
  expect(user).toBeTruthy();
  return { email, password, cookie, user };
}
