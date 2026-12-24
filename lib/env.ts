import "server-only";
import { z } from "zod";

function isEncryptionKey(value: string): boolean {
  if (/^[0-9a-fA-F]{64}$/.test(value)) return true;
  try {
    return Buffer.from(value, "base64").length === 32;
  } catch {
    return false;
  }
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.url(),
  DATABASE_URL: z
    .string()
    .min(1)
    .refine((v) => v.startsWith("postgres://") || v.startsWith("postgresql://"), {
      message: "must be a postgres connection URL",
    }),
  DIRECT_DATABASE_URL: z.string().optional(),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url(),
  HEPAID_SECRET_KEY: z
    .string()
    .regex(/^hp_(test|live)_sk_[A-Za-z0-9]+$/, "must be a HePaid secret key"),
  HEPAID_API_BASE_URL: z.url(),
  HEPAID_WEBHOOK_SECRET: z.string().min(1),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive(),
  SMTP_USER: z.string().min(1),
  SMTP_PASS: z.string().min(1),
  MAIL_FROM: z.string().min(3),
  KYC_PROVIDER: z.enum(["dojah", "stub"]).default("dojah"),
  KYC_API_BASE_URL: z.url().default("https://sandbox.dojah.io"),
  KYC_API_KEY: z.string().optional().transform((v) => (v ? v : undefined)),
  KYC_APP_ID: z.string().optional().transform((v) => (v ? v : undefined)),
  KYC_WEBHOOK_SECRET: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined)),
  KYC_OTP_SENDER_ID: z.string().min(1).default("Dojah"),
  ENCRYPTION_KEY: z.string().refine(isEncryptionKey, {
    message: "must be a base64-encoded 32-byte key or 64 hex chars",
  }),
  CRON_SECRET: z.string().min(16),
  ADMIN_SEED_EMAIL: z.email(),
  ADMIN_SEED_PASSWORD: z.string().min(8),
  ADMIN_SEED_FIRST_NAME: z.string().min(1),
  ADMIN_SEED_LAST_NAME: z.string().min(1),
  ADMIN_SEED_PHONE: z.string().min(1),
  WALLET_TO_SALARY_ENABLED: z
    .string()
    .optional()
    .transform((v) => v !== "false"),
  RUN_LIVE_TESTS: z
    .string()
    .optional()
    .transform((v) => v === "true"),
});

export type ServerEnv = z.infer<typeof envSchema>;

/**
 * Validate environment variables. Fails fast with variable names only —
 * never includes values, so secrets cannot leak into logs.
 */
export function parseEnv(raw: Record<string, string | undefined>): ServerEnv {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return result.data;
}

export const env: ServerEnv = parseEnv(process.env);
