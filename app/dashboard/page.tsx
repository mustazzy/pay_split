import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { DashboardOnboarding } from "@/components/onboarding/dashboard-onboarding";
import { SalaryAccountCard } from "@/components/salary-account/salary-account-card";
import { ExpectedDatesCard } from "@/components/dashboard/expected-dates-card";
import { RecentTransactionsCard } from "@/components/dashboard/recent-transactions-card";
import { RunNowCard } from "@/components/dashboard/run-now-card";
import { SetupPrompts } from "@/components/dashboard/setup-prompts";
import { SplitActivityCard } from "@/components/dashboard/split-activity-card";
import { DashboardSummaryCards } from "@/components/dashboard/summary-cards";
import { WalletsCard } from "@/components/dashboard/wallets-card";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";
import { getDashboardMetrics } from "@/lib/dashboard/service";
import { getOnboardingStatus } from "@/lib/onboarding/service";
import { getSalaryAccountForUser } from "@/lib/salary-accounts/service";
import DashboardLoading from "./loading";

export const instant = false;

export const metadata: Metadata = {
  title: "Dashboard",
};

export async function DashboardContent() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");

  const [onboarding, salaryAccount, metrics] = await Promise.all([
    getOnboardingStatus(session.user.id),
    getSalaryAccountForUser(session.user.id),
    getDashboardMetrics(session.user.id),
  ]);
  const user = getAppShellUser(session);
  const kycApproved = onboarding.kyc.status === "approved";

  const onboardingSection = (
    <div className="mt-8">
      <DashboardOnboarding onboarding={onboarding} />
    </div>
  );

  return (
    <AppShell activeHref="/dashboard" user={user}>
      <div className="max-w-6xl">
        <header>
          <p className="text-sm font-medium text-muted-foreground">Dashboard</p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
            Welcome, {user.firstName}.
          </h1>
          <p className="mt-3 max-w-xl text-muted-foreground">
            {onboarding.complete
              ? "Your account is verified and ready. Pick up from here whenever you need to update a detail."
              : "Finish the steps below to unlock your salary account. Completed steps stay done, so you can pick up where you left off."}
          </p>
        </header>

        {!kycApproved ? onboardingSection : null}

        <div className="mt-8">
          <DashboardSummaryCards
            summary={metrics.summary}
            expectedDates={metrics.expectedDates}
          />
        </div>

        {kycApproved ? (
          <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
            <div className="flex min-w-0 flex-col gap-6">
              <SalaryAccountCard initialAccount={salaryAccount} />
              <RunNowCard initialView={metrics.runNow} />
            </div>
            <div className="flex min-w-0 flex-col gap-6">
              <ExpectedDatesCard expectedDates={metrics.expectedDates} />
              <SetupPrompts prompts={metrics.prompts} />
            </div>
          </div>
        ) : (
          <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
            <div className="flex min-w-0 flex-col gap-6">
              <RunNowCard initialView={metrics.runNow} />
              <ExpectedDatesCard expectedDates={metrics.expectedDates} />
            </div>
            <div className="flex min-w-0 flex-col gap-6">
              <SetupPrompts prompts={metrics.prompts} />
            </div>
          </div>
        )}

        <div className="mt-6 grid gap-6 lg:grid-cols-2 lg:items-start">
          <SplitActivityCard activity={metrics.splitActivity} />
          <WalletsCard wallets={metrics.wallets} />
        </div>

        <div className="mt-6">
          <RecentTransactionsCard transactions={metrics.recentTransactions} />
        </div>

        {kycApproved ? onboardingSection : null}
      </div>
    </AppShell>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<DashboardLoading />}>
      <DashboardContent />
    </Suspense>
  );
}
