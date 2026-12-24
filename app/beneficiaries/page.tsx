import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Plus, Users } from "lucide-react";
import { AppShell } from "@/components/app-shell/app-shell";
import { BeneficiariesLoading } from "@/components/beneficiaries/beneficiaries-loading";
import { BeneficiaryCard } from "@/components/beneficiaries/beneficiary-card";
import { ButtonLink } from "@/components/ui/button-link";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";
import { listBeneficiaries } from "@/lib/beneficiaries/service";
import type { BeneficiaryView } from "@/lib/beneficiaries/view-types";

export const instant = false;

export const metadata: Metadata = {
  title: "Beneficiaries",
};

export function BeneficiariesOverview({
  beneficiaries,
}: {
  beneficiaries: BeneficiaryView[];
}) {
  return (
    <div className="max-w-6xl">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-muted-foreground">
            Beneficiaries
          </p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
            Your beneficiaries
          </h1>
          <p className="mt-3 max-w-xl text-[0.95rem] leading-relaxed text-muted-foreground">
            Save the people you support and connect them to your salary split
            rules. Every payout uses a bank account verified by name.
          </p>
        </div>
        <ButtonLink
          href="/beneficiaries/new"
          className="h-12 rounded-xl px-5 text-[0.95rem] font-semibold"
        >
          <Plus aria-hidden="true" />
          Add beneficiary
        </ButtonLink>
      </header>

      {beneficiaries.length === 0 ? (
        <section
          aria-labelledby="empty-beneficiaries-heading"
          className="mt-8 rounded-[1.25rem] border border-dashed border-border bg-card px-6 py-10 text-center sm:px-10"
        >
          <span className="mx-auto inline-flex size-12 items-center justify-center rounded-xl bg-secondary text-primary">
            <Users className="size-5" aria-hidden="true" />
          </span>
          <h2
            id="empty-beneficiaries-heading"
            className="mt-4 font-display text-xl font-semibold tracking-[-0.02em] text-foreground"
          >
            No beneficiaries yet
          </h2>
          <p className="mx-auto mt-2 max-w-md text-[0.95rem] leading-relaxed text-muted-foreground">
            Add someone you pay regularly, like a landlord or family member,
            and verify their bank account name.
          </p>
          <ButtonLink
            href="/beneficiaries/new"
            className="mt-6 h-11 rounded-xl px-5 font-semibold"
          >
            <Plus aria-hidden="true" />
            Add your first beneficiary
          </ButtonLink>
        </section>
      ) : (
        <section aria-labelledby="beneficiaries-list-heading" className="mt-8">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="beneficiaries-list-heading"
              className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
            >
              Saved beneficiaries
            </h2>
            <p className="text-[0.8125rem] text-muted-foreground">
              {beneficiaries.length}{" "}
              {beneficiaries.length === 1 ? "beneficiary" : "beneficiaries"}
            </p>
          </div>
          <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {beneficiaries.map((beneficiary) => (
              <BeneficiaryCard
                key={beneficiary.id}
                beneficiary={beneficiary}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export async function BeneficiariesContent() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in?next=%2Fbeneficiaries");

  const beneficiaries = await listBeneficiaries(session.user.id);
  return (
    <AppShell activeHref="/beneficiaries" user={getAppShellUser(session)}>
      <BeneficiariesOverview beneficiaries={beneficiaries} />
    </AppShell>
  );
}

export default function BeneficiariesPage() {
  return (
    <Suspense fallback={<BeneficiariesLoading variant="list" />}>
      <BeneficiariesContent />
    </Suspense>
  );
}
