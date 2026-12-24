"use client";

import Link from "next/link";
import {
  AlertCircle,
  ArrowUpRight,
  Loader2,
  Pause,
  Pencil,
  Play,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { StatusBadge, type StatusBadgeTone } from "@/components/dashboard/status-badge";
import { Button } from "@/components/ui/button";
import type { SplitRuleView } from "@/lib/split-rules/view-types";
import type { RuleStatus } from "@/lib/split-rules/validation";
import {
  RULE_STATUS_LABELS,
  ruleMethodSummary,
} from "@/lib/wallets/display";
import { destinationTypeLabel } from "@/lib/split-rules/display";

function statusTone(status: RuleStatus): StatusBadgeTone {
  switch (status) {
    case "active":
      return "success";
    case "paused":
      return "warning";
    case "draft":
      return "neutral";
  }
}

export function SplitRuleCard({
  rule,
  busyAction,
  onReview,
  onEdit,
  onPause,
  onResume,
  onDelete,
}: {
  rule: SplitRuleView;
  busyAction: "pause" | "resume" | null;
  onReview: (rule: SplitRuleView) => void;
  onEdit: (rule: SplitRuleView) => void;
  onPause: (rule: SplitRuleView) => void;
  onResume: (rule: SplitRuleView) => void;
  onDelete: (rule: SplitRuleView) => void;
}) {
  const titleId = `split-rule-${rule.id}-name`;
  const currency = rule.destination?.currency ?? "NGN";
  const destinationHref =
    rule.destination && rule.destinationType === "wallet"
      ? `/wallets/${rule.destination.id}`
      : rule.destination && rule.destinationType === "beneficiary"
        ? `/beneficiaries/${rule.destination.id}`
        : null;
  const destinationCategory = rule.destination
    ? rule.destination.type === "beneficiary" &&
      rule.destination.bankName &&
      rule.destination.accountNumberMasked
      ? `${rule.destination.bankName} · ${rule.destination.accountNumberMasked}`
      : null
    : null;
  const kycBlocked = rule.readiness.blockers.includes("KYC_NOT_APPROVED");
  const destinationUnavailable = rule.readiness.blockers.includes(
    "DESTINATION_UNAVAILABLE",
  );
  const busy = busyAction !== null;

  return (
    <article
      aria-labelledby={titleId}
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center rounded-full bg-secondary px-2.5 py-1 text-[0.72rem] font-semibold tabular-nums text-secondary-foreground">
          Priority {rule.priority}
        </span>
        <StatusBadge tone={statusTone(rule.status)}>
          {RULE_STATUS_LABELS[rule.status]}
        </StatusBadge>
      </div>

      <h3
        id={titleId}
        className="mt-2 font-display text-lg leading-snug font-semibold tracking-[-0.02em] text-foreground"
      >
        {rule.name}
      </h3>

      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border/80 bg-secondary/30 px-3.5 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Allocation
          </dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
            {ruleMethodSummary(rule.method, rule.value, currency)}
          </dd>
        </div>
        <div className="rounded-xl border border-border/80 bg-secondary/30 px-3.5 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Destination
          </dt>
          <dd className="mt-1 text-sm font-semibold text-foreground">
            {rule.destination ? (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>
                  {destinationTypeLabel(rule.destinationType)} ·{" "}
                  {rule.destination.name}
                </span>
                {destinationHref ? (
                  <Link
                    href={destinationHref}
                    className="inline-flex items-center gap-0.5 rounded text-[0.75rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    View
                    <ArrowUpRight className="size-3" aria-hidden="true" />
                  </Link>
                ) : null}
              </span>
            ) : (
              <span className="text-muted-foreground">Unavailable</span>
            )}
          </dd>
          {destinationCategory ? (
            <p className="mt-1 truncate text-[0.75rem] text-muted-foreground">
              {destinationCategory}
            </p>
          ) : null}
        </div>
      </dl>

      {kycBlocked || destinationUnavailable ? (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning-muted/50 px-3.5 py-3 text-[0.8125rem] leading-relaxed text-foreground">
          <AlertCircle
            className="mt-0.5 size-4 shrink-0 text-warning"
            aria-hidden="true"
          />
          <div className="min-w-0">
            {kycBlocked ? (
              <p>
                Identity verification must be approved before this rule can
                run.{" "}
                <Link
                  href="/onboarding/identity"
                  className="font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  Complete verification
                </Link>
              </p>
            ) : null}
            {destinationUnavailable ? (
              <p className={kycBlocked ? "mt-1" : undefined}>
                The destination for this rule is no longer available.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {rule.status === "draft" ? (
        <p className="mt-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
          Draft rules do not run until you review and activate them.
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2 border-t border-border/70 pt-4">
        {rule.status === "draft" ? (
          <Button
            type="button"
            onClick={() => onReview(rule)}
            disabled={busy}
            className="h-11 rounded-xl px-4 font-semibold"
          >
            <ShieldCheck aria-hidden="true" />
            Review and activate
          </Button>
        ) : null}
        {rule.status === "active" ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => onPause(rule)}
            disabled={busy}
            className="h-11 rounded-xl px-4"
          >
            {busyAction === "pause" ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Pause aria-hidden="true" />
            )}
            {busyAction === "pause" ? "Pausing…" : "Pause"}
          </Button>
        ) : null}
        {rule.status === "paused" ? (
          <Button
            type="button"
            onClick={() => onResume(rule)}
            disabled={busy}
            className="h-11 rounded-xl px-4 font-semibold"
          >
            {busyAction === "resume" ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Play aria-hidden="true" />
            )}
            {busyAction === "resume" ? "Resuming…" : "Resume"}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          onClick={() => onEdit(rule)}
          disabled={busy}
          className="h-11 rounded-xl px-4"
        >
          <Pencil aria-hidden="true" />
          Edit
        </Button>
        <Button
          type="button"
          variant="destructive"
          onClick={() => onDelete(rule)}
          disabled={busy}
          className="h-11 rounded-xl px-4"
        >
          <Trash2 aria-hidden="true" />
          Delete
        </Button>
      </div>
    </article>
  );
}
