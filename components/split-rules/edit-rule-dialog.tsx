"use client";

import { useId, useState } from "react";
import { X } from "lucide-react";
import type {
  SplitRuleDestinationOption,
  SplitRuleDetailView,
  SplitRuleView,
} from "@/lib/split-rules/view-types";
import { SplitRuleBuilderForm } from "./split-rule-builder-form";
import { SplitRuleDialog } from "./split-rule-dialog";

export function EditRuleDialog({
  rule,
  destinations,
  onClose,
  onSaved,
}: {
  rule: SplitRuleView;
  destinations: SplitRuleDestinationOption[];
  onClose: () => void;
  onSaved: (rule: SplitRuleDetailView) => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const [pending, setPending] = useState(false);

  return (
    <SplitRuleDialog
      labelledBy={titleId}
      describedBy={descriptionId}
      pending={pending}
      onClose={onClose}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id={titleId}
            className="font-display text-xl font-semibold tracking-[-0.02em] text-foreground"
          >
            Edit split rule
          </h2>
          <p
            id={descriptionId}
            className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground"
          >
            Update the rule details, allocation, or priority.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          aria-label="Close edit dialog"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-5">
        <SplitRuleBuilderForm
          key={rule.id}
          mode="edit"
          rule={rule}
          destinations={destinations}
          onSaved={onSaved}
          onCancel={onClose}
          onPendingChange={setPending}
        />
      </div>
    </SplitRuleDialog>
  );
}
