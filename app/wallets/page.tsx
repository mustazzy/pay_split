import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  Link2,
  Plus,
  Target,
  Wallet as WalletIcon,
} from "lucide-react";
import { AppShell } from "@/components/app-shell/app-shell";
import { ButtonLink } from "@/components/ui/button-link";
import { WalletCard } from "@/components/wallets/wallet-card";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";
import { formatMinorUnits } from "@/lib/format/money";
import { listWallets } from "@/lib/wallets/service";
import type { WalletSummaryView } from "@/lib/wallets/view-types";
import { WalletsLoading } from "@/components/wallets/wallets-loading";

export const instant = false;

export const metadata: Metadata = {
  title: "Wallets",
};

function SummaryStat({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: string;
  hint?: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-[1.25rem] border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[0.8125rem] font-medium text-muted-foreground">
          {label}
        </p>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          {icon}
        </span>
      </div>
      <p className="mt-3 font-display text-[1.85rem] leading-none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
        {value}
      </p>
      {hint ? (
        <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function WalletsOverview({
  wallets,
}: {
  wallets: WalletSummaryView[];
}) {
  const currency = wallets[0]?.currency ?? "NGN";
  const totalAvailableMinor = wallets.reduce(
    (total, wallet) => total + wallet.balance.availableBalanceMinor,
    0,
  );
  const totalPendingHoldMinor = wallets.reduce(
    (total, wallet) => total + wallet.balance.pendingHoldMinor,
    0,
  );
  const withTargetCount = wallets.filter(
    (wallet) => wallet.targetAmountMinor !== null,
  ).length;
  const linkedRuleCount = wallets.filter((wallet) => wallet.linkedRule).length;

  return (
    <div className="max-w-6xl">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-muted-foreground">Wallets</p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
            Your wallets
          </h1>
          <p className="mt-3 max-w-xl text-[0.95rem] leading-relaxed text-muted-foreground">
            Give part of your salary a named place to go. Track balances,
            targets, and the split rules that fund them.
          </p>
        </div>
        <ButtonLink
          href="/wallets/new"
          className="h-12 rounded-xl px-5 text-[0.95rem] font-semibold"
        >
          <Plus aria-hidden="true" />
          Create wallet
        </ButtonLink>
      </header>

      {wallets.length === 0 ? (
        <section
          aria-labelledby="empty-wallets-heading"
          className="mt-8 rounded-[1.25rem] border border-dashed border-border bg-card px-6 py-10 text-center sm:px-10"
        >
          <span className="mx-auto inline-flex size-12 items-center justify-center rounded-xl bg-secondary text-primary">
            <WalletIcon className="size-5" aria-hidden="true" />
          </span>
          <h2
            id="empty-wallets-heading"
            className="mt-4 font-display text-xl font-semibold tracking-[-0.02em] text-foreground"
          >
            No wallets yet
          </h2>
          <p className="mx-auto mt-2 max-w-md text-[0.95rem] leading-relaxed text-muted-foreground">
            Create a wallet for savings, rent, bills, or any goal you want to
            fund from your salary.
          </p>
          <ButtonLink
            href="/wallets/new"
            className="mt-6 h-11 rounded-xl px-5 font-semibold"
          >
            <Plus aria-hidden="true" />
            Create your first wallet
          </ButtonLink>
        </section>
      ) : (
        <>
          <section
            aria-labelledby="wallets-summary-heading"
            className="mt-8"
          >
            <h2 id="wallets-summary-heading" className="sr-only">
              Wallet summary
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <SummaryStat
                label="Total available"
                value={formatMinorUnits(totalAvailableMinor, currency)}
                hint={
                  totalPendingHoldMinor > 0
                    ? `${formatMinorUnits(totalPendingHoldMinor, currency)} on hold for pending transactions.`
                    : "Available across your wallets."
                }
                icon={<WalletIcon className="size-[18px]" aria-hidden="true" />}
              />
              <SummaryStat
                label="Wallets with a target"
                value={`${withTargetCount} of ${wallets.length}`}
                hint="Add or edit a target from any wallet."
                icon={<Target className="size-[18px]" aria-hidden="true" />}
              />
              <SummaryStat
                label="Linked split rules"
                value={`${linkedRuleCount} of ${wallets.length}`}
                hint="Linked rules can allocate salary into these wallets."
                icon={<Link2 className="size-[18px]" aria-hidden="true" />}
              />
            </div>
          </section>

          <section aria-labelledby="wallets-list-heading" className="mt-8">
            <h2 id="wallets-list-heading" className="sr-only">
              All wallets
            </h2>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {wallets.map((wallet) => (
                <WalletCard key={wallet.id} wallet={wallet} />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

export async function WalletsContent() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in?next=%2Fwallets");

  const wallets = await listWallets(session.user.id);
  return (
    <AppShell activeHref="/wallets" user={getAppShellUser(session)}>
      <WalletsOverview wallets={wallets} />
    </AppShell>
  );
}

export default function WalletsPage() {
  return (
    <Suspense fallback={<WalletsLoading variant="list" />}>
      <WalletsContent />
    </Suspense>
  );
}
