import "server-only";
import { env } from "@/lib/env";
import { createDojahProvider } from "@/lib/kyc/dojah";
import { createStubKycProvider } from "@/lib/kyc/stub";
import type { KycProvider } from "@/lib/kyc/provider-types";

let overrideProvider: KycProvider | null = null;

/**
 * Test seam: swap the provider client for a stub/spy. Pass null to restore
 * the environment-configured provider.
 */
export function setKycProvider(provider: KycProvider | null): void {
  overrideProvider = provider;
}

let stubProvider: KycProvider | null = null;
let dojahProvider: KycProvider | null = null;

export function getKycProvider(): KycProvider {
  if (overrideProvider) return overrideProvider;

  if (env.KYC_PROVIDER === "stub") {
    if (process.env.NODE_ENV === "production" || env.NODE_ENV === "production") {
      throw new Error("Stub KYC provider is not allowed in production");
    }
    if (!stubProvider) {
      stubProvider = createStubKycProvider({
        apiKey: env.KYC_API_KEY,
        webhookSecret: env.KYC_WEBHOOK_SECRET,
      });
    }
    return stubProvider;
  }

  if (!dojahProvider) {
    dojahProvider = createDojahProvider({
      baseUrl: env.KYC_API_BASE_URL,
      apiKey: env.KYC_API_KEY,
      appId: env.KYC_APP_ID,
      webhookSecret: env.KYC_WEBHOOK_SECRET,
      otpSenderId: env.KYC_OTP_SENDER_ID,
    });
  }
  return dojahProvider;
}
