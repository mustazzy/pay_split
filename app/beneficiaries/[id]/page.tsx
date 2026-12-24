import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  Landmark,
  ShieldCheck,
} from "lucide-react";
import { AppShell } from "@/components/app-shell/app-shell";
import { BeneficiariesLoading } from "@/components/beneficiaries/beneficiaries-loading";
import { BeneficiaryActions } from "@/components/beneficiaries/beneficiary-actions";
import { BeneficiaryCategoryIcon } from "@/components/beneficiaries/beneficiary-category-icon";
import { BeneficiaryLinkedRuleCard } from "@/components/beneficiaries/beneficiary-linked-rule-card";
import { BeneficiaryNotFound } from "@/components/beneficiaries/beneficiary-not-found";
import { BeneficiaryTransfersCard } from "@/components/beneficiaries/beneficiary-transfers-card";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";
import { beneficiaryCategoryLabel } from "@/lib/beneficiaries/display";
import { BeneficiaryError } from "@/lib/beneficiaries/errors";
import { getBeneficiaryDetail } from "@/lib/beneficiaries/service";
import type { BeneficiaryDetailView } from "@/lib/beneficiaries/view-types";
import { formatTimestamp } from "@/lib/format/date";

export const instant = false;

export const metadata: Metadata = {
  title: "Beneficiary",
};

function AccountCard({
  beneficiary,
}: {
  beneficiary: BeneficiaryDetailView;
}) {
  const verified = beneficiary.resolvedAt !== null;

  return (
    <section
      aria-labelledby="beneficiary-account-heading"
      className="rounded-[1.25rem] border border-brand-blue-100 bg-brand-blue-50 p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="beneficiary-account-heading"
            className="text-[0.8125rem] font-medium text-muted-foreground"
          >
            Bank account
          </h2>
          <p className="mt-1 text-[0.75rem] leading-relaxed text-muted-foreground">
            {verified
              ? "Verified through the bank before saving."
              : "This account name has not been confirmed yet."}
          </p>
        </div>
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-card text-primary">
          <Landmark className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      <p className="mt-4 text-[0.75rem] text-muted-foreground">Account name</p>
      <p className="mt-1 font-display text-[1.85rem] leading-tight font-semibold tracking-[-0.03em] text-foreground sm:text-[2.1rem]">
        {beneficiary.accountName ?? "Not resolved"}
      </p>
      <p className="mt-2 text-sm font-semibold text-foreground">
        {beneficiary.bankName}
      </p>
      <p className="mt-1 font-mono text-base tracking-[0.1em] text-foreground tabular-nums">
        {beneficiary.accountNumberMasked}
      </p>

      <div className="mt-4">
        {verified ? (
          <StatusBadge tone="success">
            <CheckCircle2 className="size-3.5" aria-hidden="true" />
            Verified with bank
          </StatusBadge>
        ) : (
          <StatusBadge tone="neutral">Not yet verified</StatusBadge>
        )}
      </div>

      <dl className="mt-5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-brand-blue-100/80 bg-card px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Category
          </dt>
          <dd className="mt-1 text-sm font-semibold text-foreground">
            {beneficiaryCategoryLabel(beneficiary.category)}
          </dd>
        </div>
        <div className="rounded-xl border border-brand-blue-100/80 bg-card px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Verified on
          </dt>
          <dd className="mt-1 text-sm font-semibold text-foreground">
            {beneficiary.resolvedAt
              ? formatTimestamp(beneficiary.resolvedAt)
              : "Not available"}
          </dd>
        </div>
      </dl>

      <div className="mt-4 rounded-xl border border-brand-blue-100/80 bg-card px-4 py-3">
        <p className="text-[0.75rem] font-medium text-muted-foreground">
          Narration
        </p>
        <p className="mt-1 text-sm leading-relaxed text-foreground">
          {beneficiary.narration ?? "No narration added."}
        </p>
      </div>

      <p className="mt-4 flex items-start gap-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
        <ShieldCheck
          className="mt-0.5 size-4 shrink-0 text-primary"
          aria-hidden="true"
        />
        The full account number is encrypted and only shared with the bank
        when a payout is sent.
      </p>
    </section>
  );
}

export function BeneficiaryDetailPanel({
  beneficiary,
}: {
  beneficiary: BeneficiaryDetailView;
}) {
  return (
    <div className="mx-auto max-w-6xl">
      <Link
        href="/beneficiaries"
        className="inline-flex min-h-11 items-center gap-2 rounded-lg text-[0.8125rem] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        All beneficiaries
      </Link>

      <header className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-2 text-[0.8125rem] font-medium text-muted-foreground">
            <BeneficiaryCategoryIcon
              category={beneficiary.category}
              className="size-4 text-primary"
            />
            {beneficiaryCategoryLabel(beneficiary.category)}
          </p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
            {beneficiary.name}
          </h1>
          <p className="mt-3 text-[0.95rem] leading-relaxed text-muted-foreground">
            {beneficiary.bankName}
          </p>
        </div>
        <BeneficiaryActions beneficiary={beneficiary} />
      </header>

      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <AccountCard beneficiary={beneficiary} />
          <BeneficiaryTransfersCard
            beneficiaryName={beneficiary.name}
            transfers={beneficiary.recentTransfers}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <BeneficiaryLinkedRuleCard
            beneficiaryId={beneficiary.id}
            linkedRule={beneficiary.linkedRule}
          />
        </div>
      </div>
    </div>
  );
}

export async function BeneficiaryDetailContent({
  beneficiaryId,
}: {
  beneficiaryId: string;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect(
      `/sign-in?next=${encodeURIComponent(`/beneficiaries/${beneficiaryId}`)}`,
    );
  }

  const user = getAppShellUser(session);
  let beneficiary: BeneficiaryDetailView;
  try {
    beneficiary = await getBeneficiaryDetail(session.user.id, beneficiaryId);
  } catch (error) {
    if (
      error instanceof BeneficiaryError &&
      (error.code === "BENEFICIARY_NOT_FOUND" || error.status === 400)
    ) {
      return (
        <AppShell activeHref="/beneficiaries" user={user}>
          <BeneficiaryNotFound />
        </AppShell>
      );
    }
    throw error;
  }

  return (
    <AppShell activeHref="/beneficiaries" user={user}>
      <BeneficiaryDetailPanel beneficiary={beneficiary} />
    </AppShell>
  );
}

export default async function BeneficiaryDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Suspense fallback={<BeneficiariesLoading variant="detail" />}>
      <BeneficiaryDetailContent beneficiaryId={id} />
    </Suspense>
  );
}
