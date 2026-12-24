import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { KycFlow } from "@/components/kyc/kyc-flow";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";
import { getSandboxTestIdentifiers } from "@/lib/kyc/config";
import { getKycOverview } from "@/lib/kyc/service";
import { maskPhoneE164 } from "@/lib/onboarding/mask";
import { getProfile } from "@/lib/profile/service";
import IdentityVerificationLoading from "./loading";

export const instant = false;

export const metadata: Metadata = {
  title: "Verify your identity",
};

export async function IdentityVerificationContent() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in?next=/onboarding/identity");

  const [kyc, profile] = await Promise.all([
    getKycOverview(session.user.id),
    getProfile(session.user.id),
  ]);

  return (
    <KycFlow
      initialKyc={kyc}
      sandboxIdentifiers={getSandboxTestIdentifiers(
        env.KYC_PROVIDER,
        env.KYC_API_BASE_URL,
      )}
      profile={{
        complete: profile.complete,
        countryCode: profile.countryCode,
        countryName: profile.countryName,
        maskedPhone: maskPhoneE164(profile.phoneE164),
        emailVerified: Boolean(session.user.emailVerified),
      }}
    />
  );
}

export default function IdentityVerificationPage() {
  return (
    <Suspense fallback={<IdentityVerificationLoading />}>
      <IdentityVerificationContent />
    </Suspense>
  );
}
