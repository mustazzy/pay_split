import Link from "next/link";
import { Wallet } from "lucide-react";
import { ButtonLink } from "@/components/ui/button-link";
import { formatMinorUnits } from "@/lib/format/money";
import type { DashboardWalletView } from "@/lib/dashboard/view-types";

const cardClass =
  "rounded-[1.25rem] border border-border bg-card p-5 sm:p-6";

const VISIBLE_WALLET_LIMIT = 5;

function WalletRow({ wallet }: { wallet: DashboardWalletView }) {
  const percent =
    wallet.targetPercentComplete === null
      ? null
      : Math.min(100, Math.max(0, Math.round(wallet.targetPercentComplete)));

  return (
    <li className="flex items-start gap-3 py-3.5 first:pt-0 last:pb-0">
      <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
        <Wallet className="size-[17px]" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">
              {wallet.name}
            </p>
            <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
              {wallet.categoryLabel}
              {wallet.linkedRuleName ? ` · ${wallet.linkedRuleName}` : ""}
            </p>
          </div>
          <div className="text-right">
            <p className="text-sm font-semibold tabular-nums text-foreground">
              {formatMinorUnits(wallet.availableBalanceMinor, wallet.currency)}
            </p>
            <p className="mt-0.5 text-[0.75rem] text-muted-foreground">
              Available
            </p>
          </div>
        </div>
        {wallet.targetAmountMinor !== null && percent !== null ? (
          <div className="mt-2.5 max-w-[14rem]">
            <div className="flex items-center justify-between gap-3 text-[0.72rem] text-muted-foreground">
              <span>
                Target {formatMinorUnits(wallet.targetAmountMinor, wallet.currency)}
              </span>
              <span className="tabular-nums">{percent}%</span>
            </div>
            <div
              className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-200"
              role="progressbar"
              aria-label={`${wallet.name} target progress`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>
        ) : null}
      </div>
    </li>
  );
}

export function WalletsCard({ wallets }: { wallets: DashboardWalletView[] }) {
  const visibleWallets = wallets.slice(0, VISIBLE_WALLET_LIMIT);
  const hiddenCount = wallets.length - visibleWallets.length;

  return (
    <section aria-labelledby="dashboard-wallets-heading" className={cardClass}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="dashboard-wallets-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Wallets
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Available balances in your savings and spending wallets.
          </p>
        </div>
        <Link
          href="/wallets"
          className="inline-flex min-h-11 items-center rounded-lg px-2 text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          View wallets
        </Link>
      </div>

      {wallets.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-secondary/25 px-5 py-7 text-center">
          <span className="mx-auto inline-flex size-10 items-center justify-center rounded-xl bg-card text-muted-foreground">
            <Wallet className="size-[18px]" aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-semibold text-foreground">
            No wallets created
          </p>
          <p className="mx-auto mt-1 max-w-sm text-[0.8125rem] leading-relaxed text-muted-foreground">
            Create a wallet to give part of your salary a named destination,
            like savings, rent, or an emergency fund.
          </p>
          <ButtonLink
            href="/wallets"
            variant="outline"
            className="mt-4 h-11 rounded-xl px-4"
          >
            Create a wallet
          </ButtonLink>
        </div>
      ) : (
        <>
          <ul className="mt-4 divide-y divide-border/70">
            {visibleWallets.map((wallet) => (
              <WalletRow key={wallet.id} wallet={wallet} />
            ))}
          </ul>
          {hiddenCount > 0 ? (
            <p className="mt-3 text-[0.8125rem] text-muted-foreground">
              {hiddenCount} more{" "}
              {hiddenCount === 1 ? "wallet" : "wallets"} in your wallets page.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
