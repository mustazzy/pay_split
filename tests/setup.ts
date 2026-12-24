import "dotenv/config";
import { TEST_DATABASE_URL } from "@/tests/constants";

// Tests must never touch the developer database: point the typed env loader
// and the app's DB client at the throwaway embedded Postgres started by
// tests/global-setup.ts.
process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.DIRECT_DATABASE_URL = TEST_DATABASE_URL;
process.env.RUN_LIVE_TESTS = process.env.RUN_LIVE_TESTS === "1" ? "1" : "false";
// KYC provider: deterministic stub with fake credentials for webhook signing.
// Tests that need custom provider behaviour swap it via setKycProvider().
process.env.KYC_PROVIDER = "stub";
process.env.KYC_API_KEY = "test-kyc-api-key";
process.env.KYC_APP_ID = "test-kyc-app-id";
process.env.KYC_WEBHOOK_SECRET = "test-kyc-webhook-secret";
