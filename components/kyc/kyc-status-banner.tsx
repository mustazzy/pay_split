import {
  CheckCircle2,
  CircleAlert,
  Clock,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { KycStatus } from "@/lib/onboarding/steps";

const TONE: Record<
  KycStatus,
  {
    frame: string;
    icon: string;
    title: string;
    iconComponent: typeof ShieldCheck;
  }
> = {
  approved: {
    frame: "border-success/25 bg-success-muted/70",
    icon: "text-success",
    title: "text-success",
    iconComponent: ShieldCheck,
  },
  not_started: {
    frame: "border-border bg-secondary/55",
    icon: "text-primary",
    title: "text-foreground",
    iconComponent: ShieldCheck,
  },
  in_progress: {
    frame: "border-warning/25 bg-warning-muted/80",
    icon: "text-warning",
    title: "text-warning",
    iconComponent: Clock,
  },
  pending_review: {
    frame: "border-warning/25 bg-warning-muted/80",
    icon: "text-warning",
    title: "text-warning",
    iconComponent: Clock,
  },
  action_required: {
    frame: "border-warning/25 bg-warning-muted/80",
    icon: "text-warning",
    title: "text-warning",
    iconComponent: CircleAlert,
  },
  rejected: {
    frame: "border-destructive/20 bg-destructive/[0.06]",
    icon: "text-destructive",
    title: "text-destructive",
    iconComponent: XCircle,
  },
  reverification_required: {
    frame: "border-destructive/20 bg-destructive/[0.06]",
    icon: "text-destructive",
    title: "text-destructive",
    iconComponent: RotateCcw,
  },
};

const TITLE: Record<KycStatus, string> = {
  approved: "Identity verified",
  not_started: "Identity verification required",
  in_progress: "Verification in progress",
  pending_review: "Pending review",
  action_required: "Action required",
  rejected: "Verification not approved",
  reverification_required: "Re-verification required",
};

const FALLBACK_MESSAGE: Record<KycStatus, string> = {
  approved: "Your identity is approved. Financial features are unlocked.",
  not_started:
    "Verify your identity to unlock your salary account, split rules and transfers.",
  in_progress:
    "Pick up where you left off to finish verifying your identity.",
  pending_review:
    "Your details are with our verification team. We'll update you when the review is complete.",
  action_required:
    "Follow the next step to finish verifying your identity.",
  rejected:
    "Your identity verification wasn't approved. You can start a new verification when you're ready.",
  reverification_required:
    "Your previous verification can no longer be used. Verify your identity again to restore access.",
};

export function KycStatusBanner({
  status,
  statusLabel,
  actionMessage,
  nextStep,
  className,
}: {
  status: KycStatus;
  statusLabel?: string;
  actionMessage?: string | null;
  nextStep?: string | null;
  className?: string;
}) {
  const tone = TONE[status];
  const Icon = status === "approved" ? CheckCircle2 : tone.iconComponent;
  const message =
    actionMessage?.trim() ||
    nextStep?.trim() ||
    FALLBACK_MESSAGE[status];
  const showNextStep =
    Boolean(nextStep?.trim()) &&
    nextStep?.trim() !== message &&
    status !== "approved";

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-start gap-3 rounded-2xl border px-4 py-3.5",
        tone.frame,
        className,
      )}
    >
      <span
        className={cn(
          "mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-card/75",
          tone.icon,
        )}
        aria-hidden="true"
      >
        <Icon className="size-[1.15rem]" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h2 className={cn("text-[0.95rem] font-semibold", tone.title)}>
            {TITLE[status]}
          </h2>
          {statusLabel ? (
            <span className="inline-flex items-center rounded-full bg-card/75 px-2 py-0.5 text-[0.7rem] font-medium text-foreground/75">
              {statusLabel}
            </span>
          ) : null}
        </div>
        <p className="mt-1 text-sm leading-relaxed text-foreground/75">
          {message}
        </p>
        {showNextStep ? (
          <p className="mt-1.5 text-[0.8125rem] leading-relaxed font-medium text-foreground/80">
            Next step: {nextStep}
          </p>
        ) : null}
      </div>
    </div>
  );
}
