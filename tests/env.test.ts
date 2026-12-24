import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";

const valid = {
  NODE_ENV: "test",
  APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgres://postgres:postgres@127.0.0.1:54329/paysplit",
  BETTER_AUTH_SECRET: "a".repeat(48),
  BETTER_AUTH_URL: "http://localhost:3000",
  HEPAID_SECRET_KEY: "hp_test_sk_examplekey123",
  HEPAID_API_BASE_URL: "https://hepaid-be-dev-14573850302.europe-west1.run.app/v1",
  HEPAID_WEBHOOK_SECRET: "whsec_test",
  SMTP_HOST: "smtp.example.com",
  SMTP_PORT: "587",
  SMTP_USER: "user",
  SMTP_PASS: "pass",
  MAIL_FROM: "PaySplit <no-reply@example.com>",
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  CRON_SECRET: "c".repeat(32),
  ADMIN_SEED_EMAIL: "admin@paysplit.test",
  ADMIN_SEED_PASSWORD: "password123",
  ADMIN_SEED_FIRST_NAME: "PaySplit",
  ADMIN_SEED_LAST_NAME: "Admin",
  ADMIN_SEED_PHONE: "+2348000000000",
};

describe("parseEnv", () => {
  it("parses a valid environment", () => {
    const env = parseEnv(valid);
    expect(env.DATABASE_URL).toBe(valid.DATABASE_URL);
    expect(env.SMTP_PORT).toBe(587);
    expect(env.WALLET_TO_SALARY_ENABLED).toBe(true);
    expect(env.RUN_LIVE_TESTS).toBe(false);
  });

  it("parses optional flags", () => {
    const env = parseEnv({
      ...valid,
      WALLET_TO_SALARY_ENABLED: "false",
      RUN_LIVE_TESTS: "true",
    });
    expect(env.WALLET_TO_SALARY_ENABLED).toBe(false);
    expect(env.RUN_LIVE_TESTS).toBe(true);
  });

  it("fails fast when required variables are missing and names only the fields", () => {
    const broken: Record<string, string | undefined> = { ...valid };
    delete broken.DATABASE_URL;
    delete broken.ENCRYPTION_KEY;
    let message = "";
    try {
      parseEnv(broken);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("DATABASE_URL");
    expect(message).toContain("ENCRYPTION_KEY");
    expect(message).not.toContain(valid.BETTER_AUTH_SECRET);
  });

  it("rejects malformed values", () => {
    expect(() => parseEnv({ ...valid, HEPAID_SECRET_KEY: "not-a-key" })).toThrow(
      /HEPAID_SECRET_KEY/,
    );
    expect(() => parseEnv({ ...valid, ENCRYPTION_KEY: "short" })).toThrow(
      /ENCRYPTION_KEY/,
    );
    expect(() => parseEnv({ ...valid, BETTER_AUTH_SECRET: "short" })).toThrow(
      /BETTER_AUTH_SECRET/,
    );
    expect(() => parseEnv({ ...valid, DATABASE_URL: "mysql://x" })).toThrow(
      /DATABASE_URL/,
    );
  });
});
