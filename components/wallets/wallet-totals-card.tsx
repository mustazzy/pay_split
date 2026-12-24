import { ArrowDownToLine, ArrowUpFromLine, Clock3, Sigma } from "lucide-react";
import { formatMinorUnits } from "@/lib/format/money";
import type { WalletDetailView } from "@/lib/wallets/view-types";

function TotalRow({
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
    <div className="flex items-start gap-3 py-3.5 first:pt-0 last:pb-0">
      <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <dt className="text-[0.8125rem] text-muted-foreground">{label}</dt>
        <dd className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">
          {value}
        </dd>
        {hint ? (
          <p className="mt-0.5 text-[0.75rem] leading-relaxed text-muted-foreground">
            {hint}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function WalletTotalsCard({ wallet }: { wallet: WalletDetailView }) {
  const pendingLabel =
    wallet.pendingTransactionCount === 0
      ? "None"
      : `${wallet.pendingTransactionCount} pending`;

  return (
    <section
      aria-labelledby="wallet-totals-heading"
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="wallet-totals-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Lifetime totals
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Posted movements recorded for this wallet.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <Sigma className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      <dl className="mt-4 divide-y divide-border/70">
        <TotalRow
          label="Total allocated"
          value={formatMinorUnits(wallet.totalAllocatedMinor, wallet.currency)}
          icon={<ArrowDownToLine className="size-[17px]" aria-hidden="true" />}
        />
        <TotalRow
          label="Moved back to salary"
          value={formatMinorUnits(wallet.totalMovedBackMinor, wallet.currency)}
          icon={<ArrowUpFromLine className="size-[17px]" aria-hidden="true" />}
        />
        <TotalRow
          label="Pending transactions"
          value={pendingLabel}
          hint={
            wallet.pendingTransactionCount > 0
              ? "Pending movements are not final until they succeed."
              : undefined
          }
          icon={<Clock3 className="size-[17px]" aria-hidden="true" />}
        />
      </dl>
    </section>
  );
}
