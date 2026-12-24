import { ShieldCheck } from "lucide-react";
import { KycStatusBanner } from "@/components/kyc/kyc-status-banner";
import { ButtonLink } from "@/components/ui/button-link";
import type { OnboardingStatusView } from "@/lib/onboarding/steps";
import { settingsCardClass } from "@/lib/ui/surfaces";
import { cn } from "@/lib/utils";

export function VerificationStatusCard({
  onboarding,
}: {
  onboarding: OnboardingStatusView;
}) {
  const emailStep = onboarding.steps.find((step) => step.key === "email");
  const identityStep = onboarding.steps.find(
    (step) => step.key === "identity",
  );
  const nextStep = onboarding.steps.find(
    (step) => step.key === onboarding.currentStep && !step.complete,
  );
  const canAct =
    !onboarding.complete && Boolean(nextStep?.actionHref && nextStep.actionLabel);

  return (
    <section
      id="verification"
      aria-labelledby="verification-heading"
      className={cn(settingsCardClass, "scroll-mt-24")}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[0.8125rem] font-medium text-muted-foreground">
            Verification
          </p>
          <h2
            id="verification-heading"
            className="mt-1 font-display text-xl font-semibold tracking-[-0.02em] text-foreground sm:text-[1.375rem]"
          >
            Verification status
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
            See where your identity check stands and what to do next. Your
            personal details stay masked here.
          </p>
        </div>
        <span
          className="hidden size-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-primary sm:inline-flex"
          aria-hidden="true"
        >
          <ShieldCheck className="size-5" />
        </span>
      </div>

      <KycStatusBanner
        status={onboarding.kyc.status}
        statusLabel={onboarding.kyc.statusLabel}
        actionMessage={identityStep?.description}
        nextStep={identityStep?.complete ? null : identityStep?.promptDescription}
        className="mt-5"
      />

      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-border bg-secondary/35 px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Email
          </dt>
          <dd className="mt-1 flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
            <span className="truncate">{onboarding.masked.email}</span>
            {emailStep?.statusLabel ? (
              <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.68rem] font-medium text-secondary-foreground">
                {emailStep.statusLabel}
              </span>
            ) : null}
          </dd>
        </div>
        <div className="rounded-2xl border border-border bg-secondary/35 px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Phone
          </dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
            {onboarding.masked.phone ?? "Not added"}
          </dd>
        </div>
        <div className="rounded-2xl border border-border bg-secondary/35 px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Identity
          </dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
            {onboarding.masked.identity ?? "Not submitted"}
          </dd>
        </div>
        <div className="rounded-2xl border border-border bg-secondary/35 px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Liveness
          </dt>
          <dd className="mt-1 text-sm font-semibold text-foreground">
            {onboarding.kyc.livenessLabel}
          </dd>
        </div>
      </dl>

      {canAct && nextStep?.actionHref && nextStep.actionLabel ? (
        <ButtonLink
          href={nextStep.actionHref}
          className="mt-5 h-11 rounded-xl px-5 font-semibold"
        >
          {nextStep.actionLabel}
        </ButtonLink>
      ) : null}
    </section>
  );
}
