import Link from "next/link";
import { ArrowUpRight, Landmark } from "lucide-react";
import { beneficiaryCategoryLabel } from "@/lib/beneficiaries/display";
import type { BeneficiaryView } from "@/lib/beneficiaries/view-types";
import { BeneficiaryCategoryIcon } from "./beneficiary-category-icon";

export function BeneficiaryCard({
  beneficiary,
}: {
  beneficiary: BeneficiaryView;
}) {
  return (
    <Link
      href={`/beneficiaries/${beneficiary.id}`}
      className="group flex h-full flex-col rounded-[1.25rem] border border-border bg-card p-5 transition-colors hover:border-brand-blue-200 hover:bg-brand-blue-50/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <BeneficiaryCategoryIcon category={beneficiary.category} />
        </span>
        <span className="inline-flex items-center gap-1 text-[0.75rem] font-medium text-primary">
          View beneficiary
          <ArrowUpRight
            className="size-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
            aria-hidden="true"
          />
        </span>
      </div>

      <p className="mt-4 text-[0.75rem] font-medium text-muted-foreground">
        {beneficiaryCategoryLabel(beneficiary.category)}
      </p>
      <h3 className="mt-1 font-display text-lg leading-snug font-semibold tracking-[-0.02em] text-foreground">
        {beneficiary.name}
      </h3>

      {beneficiary.accountName ? (
        <p className="mt-3 text-sm font-semibold text-foreground">
          {beneficiary.accountName}
        </p>
      ) : null}
      <p className="mt-1 flex min-w-0 items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
        <Landmark className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{beneficiary.bankName}</span>
      </p>
      <p className="mt-2 font-mono text-[0.8125rem] tracking-[0.08em] text-foreground tabular-nums">
        {beneficiary.accountNumberMasked}
      </p>

      {beneficiary.narration ? (
        <p className="mt-3 line-clamp-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
          {beneficiary.narration}
        </p>
      ) : null}

      <div className="mt-auto pt-4">
        <div className="border-t border-border/70 pt-4 text-[0.8125rem] text-muted-foreground">
          {beneficiary.resolvedAt
            ? "Bank account verified"
            : "Account not verified"}
        </div>
      </div>
    </Link>
  );
}
