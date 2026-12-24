import Link from "next/link";
import {
  Check,
  CircleAlert,
  Clock,
  Lock,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { ButtonLink } from "@/components/ui/button-link";
import { cn } from "@/lib/utils";
import type {
  OnboardingStatusView,
  OnboardingStep,
  OnboardingStepState,
} from "@/lib/onboarding/steps";

function StepMarker({
  state,
  index,
}: {
  state: OnboardingStepState;
  index: number;
}) {
  if (state === "completed") {
    return (
      <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-success-muted text-success">
        <Check className="size-4" aria-hidden="true" />
      </span>
    );
  }
  if (state === "locked") {
    return (
      <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Lock className="size-3.5" aria-hidden="true" />
      </span>
    );
  }
  const Icon =
    state === "pending_review"
      ? Clock
      : state === "rejected"
        ? XCircle
        : state === "reverification_required"
          ? RotateCcw
          : state === "in_progress"
            ? Clock
            : CircleAlert;
  return (
    <span
      className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-warning-muted text-[0.8125rem] font-semibold text-warning"
      aria-hidden="true"
    >
      {state === "action_required" ? (
        <span className="tabular-nums">{index + 1}</span>
      ) : (
        <Icon className="size-3.5" />
      )}
    </span>
  );
}

function stepTone(state: OnboardingStepState): string {
  switch (state) {
    case "completed":
      return "bg-success-muted text-success";
    case "locked":
      return "bg-muted text-muted-foreground";
    case "action_required":
    case "in_progress":
    case "pending_review":
      return "bg-warning-muted text-warning";
    case "rejected":
    case "reverification_required":
      return "bg-destructive/10 text-destructive";
  }
}

function StatusDot({ state }: { state: OnboardingStepState }) {
  return (
    <span
      className={cn(
        "inline-block size-2 rounded-full",
        state === "completed"
          ? "bg-success"
          : state === "locked"
            ? "bg-muted-foreground/50"
            : state === "rejected" || state === "reverification_required"
              ? "bg-destructive"
              : "bg-brand-amber",
      )}
      aria-hidden="true"
    />
  );
}

function StepRow({
  step,
  index,
  isCurrent,
}: {
  step: OnboardingStep;
  index: number;
  isCurrent: boolean;
}) {
  return (
    <li
      aria-current={isCurrent ? "step" : undefined}
      className={cn(
        "flex items-start gap-3.5 rounded-2xl border px-3.5 py-3.5",
        isCurrent
          ? "border-primary/20 bg-secondary/45"
          : "border-transparent",
      )}
    >
      <StepMarker state={step.state} index={index} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h3 className="text-[0.95rem] font-semibold text-foreground">
            {step.title}
          </h3>
          <span
            className={cn(
              "inline-flex items-center rounded-full px-2 py-0.5 text-[0.72rem] font-medium",
              stepTone(step.state),
            )}
          >
            {step.statusLabel}
          </span>
        </div>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {step.description}
        </p>
        {step.detail ? (
          <p className="mt-1.5 text-[0.8125rem] font-medium tabular-nums text-foreground/75">
            {step.detail}
          </p>
        ) : null}
        {step.secondaryActionHref && step.secondaryActionLabel ? (
          <Link
            href={step.secondaryActionHref}
            className="mt-2 inline-flex rounded-sm text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {step.secondaryActionLabel}
          </Link>
        ) : null}
      </div>
    </li>
  );
}

export function DashboardOnboarding({
  onboarding,
}: {
  onboarding: OnboardingStatusView;
}) {
  const currentIndex = onboarding.currentStep
    ? onboarding.steps.findIndex((step) => step.key === onboarding.currentStep)
    : -1;
  const currentStep = currentIndex >= 0 ? onboarding.steps[currentIndex] : null;
  const actionable =
    currentStep && !currentStep.complete && currentStep.promptTitle
      ? currentStep
      : null;

  return (
    <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
      <div className="flex min-w-0 flex-col gap-6">
        {onboarding.complete ? (
          <section
            aria-labelledby="onboarding-complete-heading"
            className="rounded-[1.25rem] border border-success/25 bg-success-muted/60 p-6 sm:p-8"
          >
            <div className="inline-flex size-12 items-center justify-center rounded-2xl bg-success text-success-foreground">
              <ShieldCheck className="size-6" aria-hidden="true" />
            </div>
            <p className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-success">
              <Check className="size-4" aria-hidden="true" />
              Onboarding complete
            </p>
            <h2
              id="onboarding-complete-heading"
              className="mt-2 font-display text-[1.85rem] leading-tight font-semibold tracking-[-0.03em]"
            >
              Everything is set up
            </h2>
            <p className="mt-2.5 max-w-lg text-[0.95rem] leading-relaxed text-foreground/75">
              Your email, profile and identity are verified. Financial features
              are unlocked and no further onboarding steps are needed.
            </p>
          </section>
        ) : actionable ? (
          <section
            aria-labelledby="next-step-heading"
            className="relative overflow-hidden rounded-[1.25rem] bg-brand-blue-850 px-6 py-7 text-white sm:px-8 sm:py-8"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 -right-20 size-64 rounded-full bg-brand-blue-400/20 blur-3xl"
            />
            <div className="relative">
              <p className="inline-flex items-center gap-2 text-[0.8125rem] font-medium text-brand-blue-300">
                <span className="inline-flex size-6 items-center justify-center rounded-full bg-white/10 font-display text-xs font-semibold tabular-nums text-brand-blue-200">
                  {currentIndex + 1}
                </span>
                Step {currentIndex + 1} of {onboarding.totalCount}
              </p>
              <h2
                id="next-step-heading"
                className="mt-3 font-display text-[1.85rem] leading-[1.1] font-semibold tracking-[-0.03em]"
              >
                {actionable.promptTitle}
              </h2>
              <p className="mt-2.5 max-w-md text-[0.95rem] leading-relaxed text-white/75">
                {actionable.promptDescription}
              </p>
              {actionable.actionHref && actionable.actionLabel ? (
                <ButtonLink
                  href={actionable.actionHref}
                  className="mt-6 h-11 rounded-xl bg-primary px-5 text-[0.95rem] font-semibold text-primary-foreground hover:bg-brand-blue-400"
                >
                  {actionable.actionLabel}
                </ButtonLink>
              ) : null}
            </div>
          </section>
        ) : currentStep ? (
          <section
            aria-labelledby="next-step-heading"
            className="rounded-[1.25rem] border border-border bg-card p-6 sm:p-8"
          >
            <p className="text-sm font-medium text-muted-foreground">
              Step {currentIndex + 1} of {onboarding.totalCount}
            </p>
            <h2
              id="next-step-heading"
              className="mt-2 font-display text-[1.65rem] leading-tight font-semibold tracking-[-0.03em]"
            >
              {currentStep.title}
            </h2>
            <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
              {currentStep.description}
            </p>
          </section>
        ) : null}

        <section
          aria-labelledby="steps-heading"
          className="rounded-[1.25rem] border border-border bg-card p-6 sm:p-8"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2
              id="steps-heading"
              className="font-display text-xl font-semibold tracking-[-0.02em]"
            >
              Onboarding steps
            </h2>
            <span className="text-[0.8125rem] font-medium tabular-nums text-muted-foreground">
              {onboarding.completedCount} of {onboarding.totalCount} complete
            </span>
          </div>
          <ol className="mt-5 flex flex-col gap-2">
            {onboarding.steps.map((step, index) => (
              <StepRow
                key={step.key}
                step={step}
                index={index}
                isCurrent={step.key === onboarding.currentStep && !onboarding.complete}
              />
            ))}
          </ol>
        </section>
      </div>

      <aside
        aria-labelledby="snapshot-heading"
        className="min-w-0 rounded-[1.25rem] border border-border bg-card p-6 lg:sticky lg:top-24"
      >
        <h2
          id="snapshot-heading"
          className="font-display text-lg font-semibold tracking-[-0.02em]"
        >
          Account snapshot
        </h2>
        <p className="mt-1 inline-flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
          <Lock className="size-3.5" aria-hidden="true" />
          Personal details stay masked here.
        </p>
        <dl className="mt-4 flex flex-col divide-y divide-border/70 text-sm">
          <div className="flex items-center justify-between gap-4 py-3 first:pt-1">
            <dt className="text-muted-foreground">Overall status</dt>
            <dd className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <StatusDot
                state={
                  onboarding.complete
                    ? "completed"
                    : onboarding.steps.find((s) => s.key === "identity")?.state ??
                      "action_required"
                }
              />
              {onboarding.overallLabel}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-muted-foreground">Email</dt>
            <dd className="truncate text-right font-medium text-foreground">
              {onboarding.masked.email}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-muted-foreground">Phone</dt>
            <dd className="text-right font-medium tabular-nums text-foreground">
              {onboarding.masked.phone ?? "Not added"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-muted-foreground">Identity</dt>
            <dd className="text-right font-medium tabular-nums text-foreground">
              {onboarding.masked.identity ?? "Not submitted"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-muted-foreground">Verification</dt>
            <dd className="text-right font-medium text-foreground">
              {onboarding.kyc.statusLabel}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-muted-foreground">Liveness</dt>
            <dd className="text-right font-medium text-foreground">
              {onboarding.kyc.livenessLabel}
            </dd>
          </div>
        </dl>
      </aside>
    </div>
  );
}
