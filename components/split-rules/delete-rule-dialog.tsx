"use client";

import { useId, useRef, useState } from "react";
import { AlertCircle, Loader2, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requestApiJson } from "@/lib/api/client";
import type { SplitRuleView } from "@/lib/split-rules/view-types";
import { SplitRuleDialog } from "./split-rule-dialog";

export function DeleteRuleDialog({
  rule,
  onClose,
  onDeleted,
}: {
  rule: SplitRuleView;
  onClose: () => void;
  onDeleted: (ruleId: string) => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirmDelete() {
    if (pending) return;
    setPending(true);
    setError(null);
    const response = await requestApiJson<{ rule?: { id?: string } }>(
      `/api/v1/split-rules/${rule.id}`,
      { method: "DELETE" },
    );

    if (!response.ok) {
      if (response.status === 404) {
        setPending(false);
        onDeleted(rule.id);
        return;
      }
      setPending(false);
      setError(
        response.status === 401
          ? "Your session has expired. Sign in again to delete this rule."
          : response.message,
      );
      return;
    }

    setPending(false);
    onDeleted(rule.id);
  }

  return (
    <SplitRuleDialog
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusRef={cancelButtonRef}
      pending={pending}
      onClose={onClose}
      maxWidthClass="max-w-md"
    >
      <div className="flex items-start justify-between gap-3">
        <span
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive"
          aria-hidden="true"
        >
          <Trash2 className="size-[18px]" />
        </span>
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          aria-label="Close delete dialog"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>

      <h2
        id={titleId}
        className="mt-3 font-display text-xl font-semibold tracking-[-0.02em] text-foreground"
      >
        Delete {rule.name}?
      </h2>
      <p
        id={descriptionId}
        className="mt-2 text-sm leading-relaxed text-muted-foreground"
      >
        This removes the rule from future salary splits. Past split activity
        stays in your history, and the destination can be used for a new rule
        later.
      </p>

      {error ? (
        <p
          role="alert"
          className="mt-4 flex items-start gap-2 text-sm text-destructive"
        >
          <AlertCircle
            className="mt-0.5 size-4 shrink-0"
            aria-hidden="true"
          />
          {error}
        </p>
      ) : null}

      <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
        <Button
          ref={cancelButtonRef}
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={pending}
          className="h-11 rounded-xl px-5"
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="destructive"
          onClick={() => void confirmDelete()}
          disabled={pending}
          className="h-11 rounded-xl px-5 font-semibold"
        >
          {pending ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <Trash2 aria-hidden="true" />
          )}
          {pending ? "Deleting rule…" : "Delete rule"}
        </Button>
      </div>
    </SplitRuleDialog>
  );
}
