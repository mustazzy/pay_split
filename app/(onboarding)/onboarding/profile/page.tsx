import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ProfileForm } from "@/components/onboarding/profile-form";
import { auth } from "@/lib/auth";
import { getProfile } from "@/lib/profile/service";
import ProfileSetupLoading from "./loading";

export const instant = false;

export const metadata: Metadata = {
  title: "Set up your profile",
};

export async function ProfileSetupContent() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in?next=/onboarding/profile");

  const profile = await getProfile(session.user.id);

  return (
    <ProfileForm
      firstName={session.user.firstName || session.user.name.split(" ")[0]}
      initialCountryCode={profile.countryCode}
      initialPhone={profile.phone}
      initialComplete={profile.complete}
    />
  );
}

export default function ProfileSetupPage() {
  return (
    <Suspense fallback={<ProfileSetupLoading />}>
      <ProfileSetupContent />
    </Suspense>
  );
}
