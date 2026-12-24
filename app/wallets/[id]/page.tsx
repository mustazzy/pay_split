import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AppShell } from "@/components/app-shell/app-shell";
import { RestrictedActionNotice } from "@/components/kyc/restricted-action-notice";
import { WalletActivityCard } from "@/components/wallets/wallet-activity-card";
import { WalletCategoryIcon } from "@/components/wallets/wallet-category-icon";
import { WalletLinkedRuleCard } from "@/components/wallets/wallet-linked-rule-card";
import { WalletMoveToSalary } from "@/components/wallets/wallet-move-to-salary";
import { WalletNotFound } from "@/components/wallets/wallet-not-found";
import { WalletTargetCard } from "@/components/wallets/wallet-target-card";
import { WalletToSalaryGate } from "@/components/wallets/wallet-to-salary-gate";
import { WalletTotalsCard } from "@/components/wallets/wallet-totals-card";
import { WalletsLoading } from "@/components/wallets/wallets-loading";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";
import { formatMinorUnits } from "@/lib/format/money";
import { getOnboardingStatus } from "@/lib/onboarding/service";
import type { KycStatus } from "@/lib/onboarding/steps";
import { walletCategoryLabel } from "@/lib/wallets/display";
import { WalletError } from "@/lib/wallets/errors";
import { getWalletDetail } from "@/lib/wallets/service";
import type { WalletDetailView } from "@/lib/wallets/view-types";

export const instant = false;

export const metadata: Metadata = {
  title: "Wallet",
};

function BalanceCard({ wallet }: { wallet: WalletDetailView }) {
  return (
    <section
      aria-labelledby="wallet-balance-heading"
      className="rounded-[1.25rem] border border-brand-blue-100 bg-brand-blue-50 p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="wallet-balance-heading"
            className="text-[0.8125rem] font-medium text-muted-foreground"
          >
            Available balance
          </h2>
          <p className="mt-1 text-[0.75rem] leading-relaxed text-muted-foreground">
            Calculated from your ledger after pending holds.
          </p>
        </div>
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-card text-primary">
          <WalletCategoryIcon category={wallet.category} />
        </span>
      </div>

      <p className="mt-4 font-display text-[2.4rem] leading-none font-semibold tracking-[-0.04em] tabular-nums text-foreground sm:text-[2.75rem]">
        {formatMinorUnits(
          wallet.balance.availableBalanceMinor,
          wallet.balance.currency,
        )}
      </p>

      <dl className="mt-5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-brand-blue-100/80 bg-card px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Posted balance
          </dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
            {formatMinorUnits(
              wallet.balance.postedBalanceMinor,
              wallet.balance.currency,
            )}
          </dd>
        </div>
        <div className="rounded-xl border border-brand-blue-100/80 bg-card px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Pending holds
          </dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
            {formatMinorUnits(
              wallet.balance.pendingHoldMinor,
              wallet.balance.currency,
            )}
          </dd>
        </div>
      </dl>
      {wallet.balance.pendingHoldMinor > 0 ? (
        <p className="mt-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
          Pending movements are not final until they succeed. They are held out
          of your available balance in the meantime.
        </p>
      ) : null}
    </section>
  );
}

export function WalletDetailPanel({
  wallet,
  kycStatus,
}: {
  wallet: WalletDetailView;
  kycStatus: KycStatus;
}) {
  const kycApproved = kycStatus === "approved";

  return (
    <div className="mx-auto max-w-6xl">
      <Link
        href="/wallets"
        className="inline-flex min-h-11 items-center gap-2 rounded-lg text-[0.8125rem] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        All wallets
      </Link>

      <header className="mt-3">
        <p className="inline-flex items-center gap-2 text-[0.8125rem] font-medium text-muted-foreground">
          <WalletCategoryIcon
            category={wallet.category}
            className="size-4 text-primary"
          />
          {walletCategoryLabel(wallet.category)}
        </p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
          {wallet.name}
        </h1>
        {wallet.description ? (
          <p className="mt-3 max-w-2xl text-[0.95rem] leading-relaxed text-muted-foreground">
            {wallet.description}
          </p>
        ) : null}
      </header>

      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <BalanceCard wallet={wallet} />
          <WalletTargetCard
            walletId={wallet.id}
            walletName={wallet.name}
            currency={wallet.currency}
            initialTargetAmountMinor={wallet.targetAmountMinor}
            initialTargetProgress={wallet.targetProgress}
          />
          <WalletToSalaryGate>
            {kycApproved ? (
              <WalletMoveToSalary
                walletId={wallet.id}
                walletName={wallet.name}
                currency={wallet.currency}
                initialAvailableBalanceMinor={
                  wallet.balance.availableBalanceMinor
                }
              />
            ) : (
              <RestrictedActionNotice
                status={kycStatus}
                actionName="wallet to salary moves"
              />
            )}
          </WalletToSalaryGate>
          <WalletActivityCard activity={wallet.activity} />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <WalletTotalsCard wallet={wallet} />
          <WalletLinkedRuleCard
            walletId={wallet.id}
            linkedRule={wallet.linkedRule}
            currency={wallet.currency}
          />
        </div>
      </div>
    </div>
  );
}

export async function WalletDetailContent({ walletId }: { walletId: string }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect(`/sign-in?next=${encodeURIComponent(`/wallets/${walletId}`)}`);
  }

  const user = getAppShellUser(session);
  let wallet: WalletDetailView;
  try {
    wallet = await getWalletDetail(session.user.id, walletId);
  } catch (error) {
    if (
      error instanceof WalletError &&
      (error.code === "WALLET_NOT_FOUND" || error.status === 400)
    ) {
      return (
        <AppShell activeHref="/wallets" user={user}>
          <WalletNotFound />
        </AppShell>
      );
    }
    throw error;
  }

  const onboarding = await getOnboardingStatus(session.user.id);
  return (
    <AppShell activeHref="/wallets" user={user}>
      <WalletDetailPanel wallet={wallet} kycStatus={onboarding.kyc.status} />
    </AppShell>
  );
}

export default async function WalletDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Suspense fallback={<WalletsLoading variant="detail" />}>
      <WalletDetailContent walletId={id} />
    </Suspense>
  );
}
