import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { ProfileForm } from "@/components/onboarding/profile-form";
import { ExpectedSalaryCard } from "@/components/settings/expected-salary-card";
import { NotificationPreferencesCard } from "@/components/settings/notification-preferences-card";
import { SalaryAccountSection } from "@/components/settings/salary-account-section";
import { SecurityPasswordCard } from "@/components/settings/security-password-card";
import { SettingsSidebar } from "@/components/settings/settings-sidebar";
import { VerificationStatusCard } from "@/components/settings/verification-status-card";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";
import { getOnboardingStatus } from "@/lib/onboarding/service";
import type { OnboardingStatusView } from "@/lib/onboarding/steps";
import { getProfile } from "@/lib/profile/service";
import { getSalaryAccountForUser } from "@/lib/salary-accounts/service";
import SettingsLoading from "./loading";

export const instant = false;

export const metadata: Metadata = {
  title: "Settings",
};

function nextActionFromOnboarding(
  onboarding: OnboardingStatusView,
): { label: string; href: string } | null {
  const current = onboarding.steps.find(
    (step) => step.key === onboarding.currentStep && !step.complete,
  );
  if (current?.actionLabel && current.actionHref) {
    return { label: current.actionLabel, href: current.actionHref };
  }
  const fallback = onboarding.steps.find(
    (step) => !step.complete && step.actionLabel && step.actionHref,
  );
  return fallback?.actionLabel && fallback.actionHref
    ? { label: fallback.actionLabel, href: fallback.actionHref }
    : null;
}

export async function SettingsContent() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in?next=/settings");

  const [profile, onboarding, salaryAccount] = await Promise.all([
    getProfile(session.user.id),
    getOnboardingStatus(session.user.id),
    getSalaryAccountForUser(session.user.id),
  ]);
  const user = getAppShellUser(session);
  const kycApproved = onboarding.kyc.status === "approved";
  const nextAction = nextActionFromOnboarding(onboarding);

  return (
    <AppShell activeHref="/settings" user={user}>
      <div className="max-w-6xl">
        <header>
          <p className="text-sm font-medium text-muted-foreground">Account</p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
            Settings
          </h1>
          <p className="mt-3 max-w-2xl text-muted-foreground">
            Manage your profile, verification, salary account, expected payday,
            notifications, and sign-in security.
          </p>
        </header>

        <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
          <div className="flex min-w-0 flex-col gap-6">
            <ProfileForm
              variant="settings"
              initialCountryCode={profile.countryCode}
              initialPhone={profile.phone}
              initialComplete={profile.complete}
            />
            <VerificationStatusCard onboarding={onboarding} />
            <SalaryAccountSection
              approved={kycApproved}
              initialAccount={salaryAccount}
              nextAction={nextAction}
            />
            <ExpectedSalaryCard
              initialDay={profile.expectedSalaryDay}
              initialNextDate={profile.nextExpectedSalaryDate}
            />
            <NotificationPreferencesCard
              initial={{
                notifySalaryReceived: profile.notifySalaryReceived,
                notifySplitSummary: profile.notifySplitSummary,
                notifyReceipts: profile.notifyReceipts,
              }}
            />
            <SecurityPasswordCard />
          </div>

          <SettingsSidebar
            maskedEmail={onboarding.masked.email}
            verificationLabel={onboarding.kyc.statusLabel}
            identityLabel={onboarding.masked.identity}
          />
        </div>
      </div>
    </AppShell>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsLoading />}>
      <SettingsContent />
    </Suspense>
  );
}
