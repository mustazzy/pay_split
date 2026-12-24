import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/lib/db/schema";
import {
  TEST_ADMIN_DATABASE_URL,
  TEST_DATABASE_URL,
  TEST_DB_PORT,
} from "@/tests/constants";

export { TEST_ADMIN_DATABASE_URL, TEST_DATABASE_URL, TEST_DB_PORT };

export function createTestDb(url: string = TEST_DATABASE_URL) {
  const client = postgres(url, {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });
  const db = drizzle(client, { schema });
  return { db, client };
}

function describeError(error: unknown): { code?: string; message: string } {
  if (!error || typeof error !== "object") {
    return { message: String(error) };
  }
  const err = error as {
    code?: string;
    message?: string;
    cause?: unknown;
  };
  const cause =
    err.cause && typeof err.cause === "object"
      ? (err.cause as { code?: string; message?: string })
      : undefined;
  return {
    code: err.code ?? cause?.code,
    message: [err.message, cause?.message].filter(Boolean).join(" | "),
  };
}

export async function expectPgError(
  promise: Promise<unknown>,
  expected: { code?: string; message?: RegExp },
): Promise<{ code?: string; message: string }> {
  let caught: { code?: string; message: string } | undefined;
  try {
    await promise;
  } catch (error) {
    caught = describeError(error);
  }
  if (!caught) {
    throw new Error("Expected a Postgres error, but the query succeeded");
  }
  if (expected.code && caught.code !== expected.code) {
    throw new Error(
      `Expected Postgres error code ${expected.code}, got ${caught.code}: ${caught.message}`,
    );
  }
  if (expected.message && !expected.message.test(caught.message)) {
    throw new Error(
      `Expected error message matching ${expected.message}, got: ${caught.message}`,
    );
  }
  return caught;
}
