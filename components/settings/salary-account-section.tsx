import { Landmark } from "lucide-react";
import { SalaryAccountCard } from "@/components/salary-account/salary-account-card";
import { ButtonLink } from "@/components/ui/button-link";
import type { SalaryAccountView } from "@/lib/salary-accounts/view-types";
import { settingsCardClass } from "@/lib/ui/surfaces";
import { cn } from "@/lib/utils";

export function SalaryAccountSection({
  approved,
  initialAccount,
  nextAction,
}: {
  approved: boolean;
  initialAccount: SalaryAccountView | null;
  nextAction: { label: string; href: string } | null;
}) {
  if (approved) {
    return (
      <div id="salary-account" className="scroll-mt-24">
        <SalaryAccountCard initialAccount={initialAccount} />
      </div>
    );
  }

  return (
    <section
      id="salary-account"
      aria-labelledby="salary-account-heading"
      className={cn(settingsCardClass, "scroll-mt-24")}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[0.8125rem] font-medium text-muted-foreground">
            Salary account
          </p>
          <h2
            id="salary-account-heading"
            className="mt-1 font-display text-xl font-semibold tracking-[-0.02em] text-foreground sm:text-[1.375rem]"
          >
            Salary account locked
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
            Your dedicated salary account unlocks once identity verification
            is approved. After that, your bank details will appear here so you
            can copy or share them with your employer.
          </p>
        </div>
        <span
          className="hidden size-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-primary sm:inline-flex"
          aria-hidden="true"
        >
          <Landmark className="size-5" />
        </span>
      </div>

      {nextAction ? (
        <ButtonLink
          href={nextAction.href}
          className="mt-5 h-11 rounded-xl px-5 font-semibold"
        >
          {nextAction.label}
        </ButtonLink>
      ) : null}
    </section>
  );
}
