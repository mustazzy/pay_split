import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import EmbeddedPostgres from "embedded-postgres";
import { runMigrations } from "../lib/db/migrate";
import { seedDatabase } from "../lib/db/seed";
import {
  E2E_APP_PORT,
  E2E_APP_URL,
  E2E_CONTROL_URL,
  E2E_CRON_SECRET,
  E2E_DB_NAME,
  E2E_DB_PORT,
  E2E_DB_URL,
  E2E_PROVIDER_PORT,
  E2E_SMTP_PORT,
  E2E_WEBHOOK_SECRET,
} from "../e2e/constants";
import { startHePaidMock } from "./e2e/hepaid-mock";
import { startSmtpCapture } from "./e2e/smtp-capture";

const DATA_DIR = path.join("/tmp/opencode", "paysplit-e2e-pg");

async function main() {
  await fs.rm(DATA_DIR, { recursive: true, force: true });

  const pg = new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    port: E2E_DB_PORT,
    user: "postgres",
    password: "postgres",
    persistent: true,
    onLog: () => {},
    onError: () => {},
  });

  await pg.initialise();
  await pg.start();
  await pg.createDatabase(E2E_DB_NAME);
  await runMigrations(E2E_DB_URL);
  await seedDatabase(E2E_DB_URL, {
    email: "admin-e2e@example.test",
    password: "Password123!",
    firstName: "Admin",
    lastName: "Tester",
    phone: "+2348012345678",
  });

  const smtp = await startSmtpCapture(E2E_SMTP_PORT);
  const provider = await startHePaidMock(E2E_PROVIDER_PORT, smtp.messages);

  const nextBin = path.join(
    process.cwd(),
    "node_modules",
    "next",
    "dist",
    "bin",
    "next",
  );

  const childEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    NODE_ENV: "development",
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_DIST_DIR: ".next-e2e",
    APP_URL: E2E_APP_URL,
    BETTER_AUTH_URL: E2E_APP_URL,
    BETTER_AUTH_SECRET: "e2e-better-auth-secret-0123456789abcdef",
    DATABASE_URL: E2E_DB_URL,
    DIRECT_DATABASE_URL: E2E_DB_URL,
    HEPAID_SECRET_KEY: "hp_test_sk_e2e0123456789abcdef",
    HEPAID_API_BASE_URL: `${E2E_CONTROL_URL}/v1`,
    HEPAID_WEBHOOK_SECRET: E2E_WEBHOOK_SECRET,
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(E2E_SMTP_PORT),
    SMTP_USER: "e2e",
    SMTP_PASS: "e2e",
    MAIL_FROM: "PaySplit <no-reply@paysplit.test>",
    KYC_PROVIDER: "stub",
    KYC_API_BASE_URL: "https://sandbox.dojah.io",
    KYC_API_KEY: "e2e-kyc-api-key",
    KYC_APP_ID: "e2e-kyc-app-id",
    KYC_WEBHOOK_SECRET: "e2e-kyc-webhook-secret",
    KYC_OTP_SENDER_ID: "Dojah",
    ENCRYPTION_KEY: "a".repeat(64),
    CRON_SECRET: E2E_CRON_SECRET,
    ADMIN_SEED_EMAIL: "admin-e2e@example.test",
    ADMIN_SEED_PASSWORD: "Password123!",
    ADMIN_SEED_FIRST_NAME: "Admin",
    ADMIN_SEED_LAST_NAME: "Tester",
    ADMIN_SEED_PHONE: "+2348012345678",
    WALLET_TO_SALARY_ENABLED: "true",
    RUN_LIVE_TESTS: "false",
  };

  const nextProcess = spawn(
    process.execPath,
    [nextBin, "dev", "-p", String(E2E_APP_PORT)],
    {
      cwd: process.cwd(),
      env: childEnv,
      stdio: "inherit",
      detached: true,
    },
  );

  let shuttingDown = false;

  async function shutdown(exitCode = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      if (nextProcess.pid) {
        process.kill(-nextProcess.pid, "SIGTERM");
      }
    } catch {
      // Process may already be gone.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      if (nextProcess.pid) {
        process.kill(-nextProcess.pid, "SIGKILL");
      }
    } catch {
      // Ignore.
    }
    await Promise.allSettled([provider.close(), smtp.close()]);
    await pg.stop().catch(() => {});
    await fs.rm(DATA_DIR, { recursive: true, force: true }).catch(() => {});
    process.exit(exitCode);
  }

  process.on("SIGTERM", () => {
    void shutdown(0);
  });
  process.on("SIGINT", () => {
    void shutdown(0);
  });
  nextProcess.on("exit", (code) => {
    if (!shuttingDown) {
      console.error(`E2E Next server exited with code ${code ?? "unknown"}`);
      void shutdown(1);
    }
  });
}

main().catch(async (error: unknown) => {
  console.error(
    "E2E server failed to start:",
    error instanceof Error ? error.message : error,
  );
  await fs.rm(DATA_DIR, { recursive: true, force: true }).catch(() => {});
  process.exit(1);
});
