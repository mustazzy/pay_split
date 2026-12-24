import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AppShell } from "@/components/app-shell/app-shell";
import { SplitRuleBuilderForm } from "@/components/split-rules/split-rule-builder-form";
import { SplitRulesLoading } from "@/components/split-rules/split-rules-loading";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";
import { listBeneficiaries } from "@/lib/beneficiaries/service";
import { buildSplitRuleDestinationOptions } from "@/lib/split-rules/options";
import { listSplitRules } from "@/lib/split-rules/service";
import { listWallets } from "@/lib/wallets/service";

export const instant = false;

export const metadata: Metadata = {
  title: "New split rule",
};

export async function NewSplitRuleContent() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in?next=%2Fsplit%2Fnew");

  const [wallets, beneficiaries, rules] = await Promise.all([
    listWallets(session.user.id),
    listBeneficiaries(session.user.id),
    listSplitRules(session.user.id),
  ]);
  const destinations = buildSplitRuleDestinationOptions(
    wallets,
    beneficiaries,
    rules,
  );

  return (
    <AppShell activeHref="/split" user={getAppShellUser(session)}>
      <div className="mx-auto max-w-2xl">
        <Link
          href="/split"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg text-[0.8125rem] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to split rules
        </Link>
        <div className="mt-2">
          <p className="text-sm font-medium text-muted-foreground">
            New split rule
          </p>
          <h1 className="mt-1.5 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground">
            Create a split rule
          </h1>
          <p className="mt-2 text-[0.95rem] leading-relaxed text-muted-foreground">
            Save the rule as a draft, then review and confirm activation.
            Nothing is allocated until you activate it.
          </p>
        </div>
        <div className="mt-6 rounded-[1.25rem] border border-border bg-card p-5 sm:p-6">
          <SplitRuleBuilderForm destinations={destinations} />
        </div>
      </div>
    </AppShell>
  );
}

export default function NewSplitRulePage() {
  return (
    <Suspense fallback={<SplitRulesLoading variant="form" />}>
      <NewSplitRuleContent />
    </Suspense>
  );
}
