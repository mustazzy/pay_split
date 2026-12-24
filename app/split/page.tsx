import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { SplitRulesLoading } from "@/components/split-rules/split-rules-loading";
import { SplitRulesWorkspace } from "@/components/split-rules/split-rules-workspace";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";
import { listBeneficiaries } from "@/lib/beneficiaries/service";
import type { DashboardRunNowBlocker, DashboardRunNowView } from "@/lib/dashboard/view-types";
import { getOnboardingStatus } from "@/lib/onboarding/service";
import { buildSplitRuleDestinationOptions } from "@/lib/split-rules/options";
import { listSplitRules } from "@/lib/split-rules/service";
import type { RuleDestinationType } from "@/lib/split-rules/validation";
import { previewManualSplit } from "@/lib/splits/service";
import { listWallets } from "@/lib/wallets/service";

export const instant = false;

export const metadata: Metadata = {
  title: "Split rules",
};

type SearchParamValue = string | string[] | undefined;
export type SplitSearchParams = Record<string, SearchParamValue>;

function firstParam(value: SearchParamValue): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function parseDestinationType(
  value: string | null,
): RuleDestinationType | null {
  return value === "wallet" || value === "beneficiary" ? value : null;
}

export async function SplitContent({
  searchParams,
}: {
  searchParams?: Promise<SplitSearchParams>;
} = {}) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in?next=%2Fsplit");

  const resolvedParams = searchParams ? await searchParams : {};
  const [rules, wallets, beneficiaries, onboarding] = await Promise.all([
    listSplitRules(session.user.id),
    listWallets(session.user.id),
    listBeneficiaries(session.user.id),
    getOnboardingStatus(session.user.id),
  ]);

  const destinations = buildSplitRuleDestinationOptions(
    wallets,
    beneficiaries,
    rules,
  );
  const currency = wallets[0]?.currency ?? "NGN";
  let runNowView: DashboardRunNowView;

  if (onboarding.kyc.status !== "approved") {
    runNowView = {
      eligible: false,
      blockers: ["KYC_NOT_APPROVED"],
      currency,
      availableBalanceMinor: 0,
      totalRequestedMinor: 0,
      totalAllocatedMinor: 0,
      remainderMinor: 0,
      allocationCount: 0,
      message: "Verify your identity to unlock Run Now.",
    };
  } else {
    try {
      const preview = await previewManualSplit(session.user.id);
      runNowView = {
        eligible: preview.canRun,
        blockers: preview.blockers as DashboardRunNowBlocker[],
        currency: preview.currency,
        availableBalanceMinor: preview.availableBalanceMinor,
        totalRequestedMinor: preview.totalRequestedMinor,
        totalAllocatedMinor: preview.totalAllocatedMinor,
        remainderMinor: preview.remainderMinor,
        allocationCount: preview.allocations.length,
        message: preview.message,
      };
    } catch {
      runNowView = {
        eligible: false,
        blockers: [],
        currency,
        availableBalanceMinor: 0,
        totalRequestedMinor: 0,
        totalAllocatedMinor: 0,
        remainderMinor: 0,
        allocationCount: 0,
        message: "Run Now is temporarily unavailable. Try again shortly.",
      };
    }
  }

  const destinationType = parseDestinationType(
    firstParam(resolvedParams.destinationType),
  );
  const destinationId = firstParam(resolvedParams.destinationId);
  const requestedDestination =
    destinationType && destinationId
      ? destinations.find(
          (option) =>
            option.type === destinationType && option.id === destinationId,
        )
      : null;
  if (requestedDestination?.existingRuleId) {
    redirect(`/split?edit=${encodeURIComponent(requestedDestination.existingRuleId)}`);
  }
  const builderPrefill =
    destinationType && destinationId && requestedDestination
      ? { type: destinationType, id: destinationId }
      : null;
  const reviewRuleId = firstParam(resolvedParams.review);
  const editRuleId = firstParam(resolvedParams.edit);
  const showBuilder = firstParam(resolvedParams.create) === "1";

  return (
    <AppShell activeHref="/split" user={getAppShellUser(session)}>
      <SplitRulesWorkspace
        initialRules={rules}
        destinations={destinations}
        runNowView={runNowView}
        showBuilder={showBuilder}
        builderPrefill={builderPrefill}
        initialEditRuleId={reviewRuleId ? null : editRuleId}
        initialReviewRuleId={reviewRuleId}
      />
    </AppShell>
  );
}

export default function SplitPage({
  searchParams,
}: {
  searchParams: Promise<SplitSearchParams>;
}) {
  return (
    <Suspense fallback={<SplitRulesLoading variant="list" />}>
      <SplitContent searchParams={searchParams} />
    </Suspense>
  );
}
