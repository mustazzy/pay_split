import { Check, Circle } from "lucide-react";
import type { KycFlowConfig } from "@/lib/kyc/config";
import type { KycVerificationView } from "@/lib/kyc/view-types";
import type { KycStatus } from "@/lib/onboarding/steps";
import { cn } from "@/lib/utils";

type ProgressState = "complete" | "active" | "pending";

interface ProgressStep {
  key: string;
  label: string;
  state: ProgressState;
}

function buildSteps(
  flow: KycFlowConfig,
  verification: KycVerificationView | null,
  status: KycStatus,
): ProgressStep[] {
  const restarting =
    !verification ||
    status === "rejected" ||
    status === "reverification_required";

  const details: ProgressState = restarting
    ? "active"
    : verification
      ? "complete"
      : "active";

  const steps: ProgressStep[] = [
    { key: "details", label: "Details", state: details },
  ];

  if (flow.requiresCode) {
    const codeState: ProgressState = restarting
      ? "pending"
      : verification?.codeVerified
        ? "complete"
        : verification?.stage === "awaiting_code"
          ? "active"
          : "pending";
    steps.push({ key: "code", label: "Code", state: codeState });
  }

  if (flow.requiresLiveness) {
    const livenessState: ProgressState = restarting
      ? "pending"
      : verification?.livenessStatus === "passed"
        ? "complete"
        : verification?.stage === "awaiting_liveness"
          ? "active"
          : "pending";
    steps.push({ key: "liveness", label: "Liveness", state: livenessState });
  }

  const reviewState: ProgressState = restarting
    ? "pending"
    : status === "approved"
      ? "complete"
      : status === "pending_review"
        ? "active"
        : "pending";
  steps.push({
    key: "review",
    label: flow.manualReview ? "Review" : "Result",
    state: reviewState,
  });

  return steps;
}

export function KycProgress({
  flow,
  verification,
  status,
  className,
}: {
  flow: KycFlowConfig;
  verification: KycVerificationView | null;
  status: KycStatus;
  className?: string;
}) {
  const steps = buildSteps(flow, verification, status);

  return (
    <ol
      aria-label="Verification progress"
      className={cn(
        "flex items-center gap-1 rounded-2xl border border-border/70 bg-secondary/30 px-2.5 py-2.5 sm:gap-2 sm:px-3",
        className,
      )}
    >
      {steps.map((step, index) => (
        <li
          key={step.key}
          aria-current={step.state === "active" ? "step" : undefined}
          className="flex min-w-0 flex-1 items-center gap-1 sm:gap-1.5"
        >
          <span
            className={cn(
              "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[0.65rem] font-semibold tabular-nums",
              step.state === "complete" && "bg-success text-success-foreground",
              step.state === "active" &&
                "bg-primary text-primary-foreground ring-2 ring-primary/15",
              step.state === "pending" &&
                "bg-muted text-muted-foreground",
            )}
            aria-hidden="true"
          >
            {step.state === "complete" ? (
              <Check className="size-3" />
            ) : step.state === "active" ? (
              index + 1
            ) : (
              <Circle className="size-2 fill-current" />
            )}
          </span>
          <span
            className={cn(
              "truncate text-[0.7rem] font-medium sm:text-[0.75rem]",
              step.state === "active"
                ? "text-foreground"
                : step.state === "complete"
                  ? "text-success"
                  : "text-muted-foreground",
            )}
          >
            {step.label}
          </span>
          {index < steps.length - 1 ? (
            <span
              aria-hidden="true"
              className={cn(
                "ml-1 hidden h-px min-w-2 flex-1 sm:block",
                step.state === "complete" ? "bg-success/35" : "bg-border",
              )}
            />
          ) : null}
        </li>
      ))}
    </ol>
  );
}
