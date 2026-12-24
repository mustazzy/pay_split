import Link from "next/link";
import { ArrowRight, Link2 } from "lucide-react";
import {
  StatusBadge,
  type StatusBadgeTone,
} from "@/components/dashboard/status-badge";
import { ButtonLink } from "@/components/ui/button-link";
import type { BeneficiaryLinkedRuleView } from "@/lib/beneficiaries/view-types";
import { RULE_STATUS_LABELS, ruleMethodSummary } from "@/lib/wallets/display";
import type { RuleStatus } from "@/lib/split-rules/validation";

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

export function BeneficiaryLinkedRuleCard({
  beneficiaryId,
  linkedRule,
}: {
  beneficiaryId: string;
  linkedRule: BeneficiaryLinkedRuleView | null;
}) {
  const createRuleHref = `/split?destinationType=beneficiary&destinationId=${encodeURIComponent(beneficiaryId)}&create=1`;

  return (
    <section
      aria-labelledby="beneficiary-linked-rule-heading"
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="beneficiary-linked-rule-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Linked split rule
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            The rule that pays this beneficiary when your salary is split.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <Link2 className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      {linkedRule ? (
        <>
          <div className="mt-4 rounded-xl border border-border bg-secondary/35 px-4 py-3.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="text-sm font-semibold text-foreground">
                {linkedRule.name}
              </p>
              <StatusBadge tone={statusTone(linkedRule.status)}>
                {RULE_STATUS_LABELS[linkedRule.status]}
              </StatusBadge>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-[0.8125rem]">
              <div>
                <dt className="text-muted-foreground">Allocation</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-foreground">
                  {ruleMethodSummary(linkedRule.method, linkedRule.value)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Priority</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-foreground">
                  {linkedRule.priority}
                </dd>
              </div>
            </dl>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Link
              href="/split"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              Manage split rules
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
            <Link
              href={`/split?edit=${encodeURIComponent(linkedRule.id)}`}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-[0.8125rem] font-medium text-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              Reconfigure rule
            </Link>
          </div>
        </>
      ) : (
        <div className="mt-4 rounded-xl border border-dashed border-border bg-secondary/25 px-4 py-5">
          <h3 className="text-sm font-semibold text-foreground">
            No split rule linked
          </h3>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Create a rule to send part of your salary to this beneficiary on
            payday.
          </p>
          <ButtonLink
            href={createRuleHref}
            variant="outline"
            className="mt-3 h-11 rounded-xl px-4"
          >
            Create split rule
          </ButtonLink>
        </div>
      )}
    </section>
  );
}
