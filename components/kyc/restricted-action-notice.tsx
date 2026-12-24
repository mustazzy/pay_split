import { ArrowRight, LockKeyhole } from "lucide-react";
import { ButtonLink } from "@/components/ui/button-link";
import { getRestrictedActionCopy } from "@/lib/kyc/locked-copy";
import type { KycStatus } from "@/lib/onboarding/steps";
import { cn } from "@/lib/utils";

export function RestrictedActionNotice({
  status,
  actionMessage,
  nextStep,
  actionName,
  className,
}: {
  status: KycStatus;
  actionMessage?: string | null;
  nextStep?: string | null;
  actionName?: string;
  className?: string;
}) {
  const copy = getRestrictedActionCopy({
    status,
    actionMessage,
    nextStep,
    actionName,
  });
  if (!copy) return null;

  return (
    <section
      aria-labelledby="restricted-action-heading"
      className={cn(
        "rounded-[1.25rem] border border-border bg-card p-5 sm:p-6",
        className,
      )}
    >
      <div className="flex items-start gap-3.5">
        <span
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-warning-muted text-warning"
          aria-hidden="true"
        >
          <LockKeyhole className="size-[1.15rem]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[0.75rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
            Locked until verified
          </p>
          <h2
            id="restricted-action-heading"
            className="mt-1 font-display text-[1.15rem] leading-snug font-semibold tracking-[-0.02em]"
          >
            {copy.title}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            {copy.whyLocked}
          </p>
          <p className="mt-2 text-sm leading-relaxed font-medium text-foreground/85">
            Next step: {copy.nextStep}
          </p>
          <ButtonLink
            href={copy.ctaHref}
            variant="outline"
            className="mt-4 h-10 rounded-xl px-4 text-[0.875rem] font-semibold"
          >
            {copy.ctaLabel}
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </ButtonLink>
        </div>
      </div>
    </section>
  );
}
