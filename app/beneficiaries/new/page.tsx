import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AppShell } from "@/components/app-shell/app-shell";
import { BeneficiariesLoading } from "@/components/beneficiaries/beneficiaries-loading";
import { BeneficiaryCreateForm } from "@/components/beneficiaries/beneficiary-create-form";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";

export const instant = false;

export const metadata: Metadata = {
  title: "New beneficiary",
};

export async function NewBeneficiaryContent() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in?next=%2Fbeneficiaries%2Fnew");

  return (
    <AppShell activeHref="/beneficiaries" user={getAppShellUser(session)}>
      <div className="mx-auto max-w-2xl">
        <Link
          href="/beneficiaries"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg text-[0.8125rem] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to beneficiaries
        </Link>
        <div className="mt-2">
          <BeneficiaryCreateForm />
        </div>
      </div>
    </AppShell>
  );
}

export default function NewBeneficiaryPage() {
  return (
    <Suspense fallback={<BeneficiariesLoading variant="form" />}>
      <NewBeneficiaryContent />
    </Suspense>
  );
}
