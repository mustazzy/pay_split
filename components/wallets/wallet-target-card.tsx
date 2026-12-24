"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  Loader2,
  Pencil,
  Target,
  X,
} from "lucide-react";
import {
  FormBanner,
  FormField,
  inputClass,
} from "@/components/auth/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requestApiJson } from "@/lib/api/client";
import {
  formatMinorUnits,
  formatMinorUnitsInput,
  parseMajorUnitsToMinor,
} from "@/lib/format/money";
import type {
  WalletDetailView,
  WalletTargetProgressView,
} from "@/lib/wallets/view-types";
import { cn } from "@/lib/utils";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";

function formatPercent(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function WalletTargetCard({
  walletId,
  walletName,
  currency,
  initialTargetAmountMinor,
  initialTargetProgress,
}: {
  walletId: string;
  walletName: string;
  currency: string;
  initialTargetAmountMinor: number | null;
  initialTargetProgress: WalletTargetProgressView | null;
}) {
  const router = useRouter();
  const [targetAmountMinor, setTargetAmountMinor] = useState(
    initialTargetAmountMinor,
  );
  const [targetProgress, setTargetProgress] = useState(initialTargetProgress);
  const [syncedTarget, setSyncedTarget] = useState(initialTargetAmountMinor);
  if (initialTargetAmountMinor !== syncedTarget) {
    setSyncedTarget(initialTargetAmountMinor);
    setTargetAmountMinor(initialTargetAmountMinor);
    setTargetProgress(initialTargetProgress);
  }

  const [editing, setEditing] = useState(false);
  const [amountInput, setAmountInput] = useState(
    formatMinorUnitsInput(initialTargetAmountMinor),
  );
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState<"save" | "remove" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  function openEditor() {
    setAmountInput(formatMinorUnitsInput(targetAmountMinor));
    setFieldError(null);
    setFormError(null);
    setNotice(null);
    setEditing(true);
  }

  function closeEditor() {
    if (pending) return;
    setEditing(false);
    setFieldError(null);
    setFormError(null);
  }

  async function updateTarget(nextTargetMinor: number | null, action: "save" | "remove") {
    if (pending) return;
    setPending(action);
    setFieldError(null);
    setFormError(null);
    setNotice(null);

    const response = await requestApiJson<{ wallet?: WalletDetailView }>(
      `/api/v1/wallets/${walletId}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetAmountMinor: nextTargetMinor }),
      },
    );

    if (!response.ok) {
      setPending(null);
      if (response.status === 401) {
        setFormError("Your session has expired. Sign in again to update this target.");
        return;
      }
      if (response.fields?.targetAmountMinor) {
        setFieldError(response.fields.targetAmountMinor);
        focusFirstInvalid();
      } else if (response.fields?.form) {
        setFormError(response.fields.form);
      } else {
        setFormError(response.message);
      }
      return;
    }

    const updated = response.data.wallet;
    setPending(null);
    setEditing(false);
    setTargetAmountMinor(
      updated ? updated.targetAmountMinor : nextTargetMinor,
    );
    setTargetProgress(updated ? updated.targetProgress : null);
    setNotice(
      nextTargetMinor === null
        ? "Target removed."
        : "Target updated.",
    );
    router.refresh();
  }

  function submitTarget(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const parsed = parseMajorUnitsToMinor(amountInput);
    if (!parsed.ok) {
      setFieldError(parsed.error);
      setFormError(null);
      focusFirstInvalid();
      return;
    }
    void updateTarget(parsed.amountMinor, "save");
  }

  const hasTarget = targetAmountMinor !== null;
  const progress = targetProgress;
  const visualPercent = progress
    ? Math.min(100, Math.max(0, Math.round(progress.percentComplete)))
    : 0;

  return (
    <section
      aria-labelledby="wallet-target-heading"
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="wallet-target-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Target progress
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Track how close this wallet is to its savings goal.
          </p>
        </div>
        {!editing ? (
          <Button
            type="button"
            variant="outline"
            onClick={openEditor}
            className="h-11 rounded-xl px-4"
          >
            {hasTarget ? (
              <Pencil aria-hidden="true" />
            ) : (
              <Target aria-hidden="true" />
            )}
            {hasTarget ? "Edit target" : "Add target"}
          </Button>
        ) : null}
      </div>

      {notice ? (
        <p
          role="status"
          className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-success"
        >
          <Check className="size-4" aria-hidden="true" />
          {notice}
        </p>
      ) : null}

      {editing ? (
        <form
          ref={formRef}
          onSubmit={submitTarget}
          noValidate
          className="mt-5 space-y-4"
        >
          {formError ? (
            <FormBanner variant="error">{formError}</FormBanner>
          ) : null}
          <FormField
            id="walletTargetAmount"
            label="Target amount"
            error={fieldError ?? undefined}
            hint="Enter a goal in naira. You can remove the target at any time."
          >
            <div className="relative">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm font-medium text-muted-foreground"
              >
                ₦
              </span>
              <Input
                id="walletTargetAmount"
                name="targetAmount"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                value={amountInput}
                onChange={(event) => {
                  setAmountInput(event.target.value);
                  setFieldError(null);
                  setFormError(null);
                }}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={
                  fieldError
                    ? "walletTargetAmount-error"
                    : "walletTargetAmount-hint"
                }
                className={cn(inputClass, "pl-8 tabular-nums")}
              />
            </div>
          </FormField>
          <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
            <Button
              type="submit"
              disabled={pending !== null}
              className="h-11 rounded-xl px-5 font-semibold"
            >
              {pending === "save" ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <Check aria-hidden="true" />
              )}
              {pending === "save" ? "Saving target…" : "Save target"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={closeEditor}
              disabled={pending !== null}
              className="h-11 rounded-xl px-5"
            >
              <X aria-hidden="true" />
              Cancel
            </Button>
            {hasTarget ? (
              <Button
                type="button"
                variant="destructive"
                onClick={() => void updateTarget(null, "remove")}
                disabled={pending !== null}
                className="h-11 rounded-xl px-5 sm:ml-auto"
              >
                {pending === "remove" ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : null}
                {pending === "remove" ? "Removing target…" : "Remove target"}
              </Button>
            ) : null}
          </div>
        </form>
      ) : hasTarget && progress ? (
        <div className="mt-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[0.75rem] text-muted-foreground">
                Current balance
              </p>
              <p className="mt-1 font-display text-[1.65rem] leading-none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
                {formatMinorUnits(progress.currentAmountMinor, currency)}
              </p>
            </div>
            <div className="text-right">
              <p className="text-[0.75rem] text-muted-foreground">
                Target{" "}
                {formatMinorUnits(progress.targetAmountMinor, currency)}
              </p>
              <p className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                {formatPercent(progress.percentComplete)}% complete
              </p>
            </div>
          </div>
          <div
            className="mt-4 h-2 overflow-hidden rounded-full bg-gray-200"
            role="progressbar"
            aria-label={`${walletName} target progress`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={visualPercent}
          >
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${visualPercent}%` }}
            />
          </div>
          <p className="mt-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
            {progress.remainingAmountMinor === 0 ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-success">
                <Check className="size-4" aria-hidden="true" />
                Target reached
              </span>
            ) : (
              <>
                {formatMinorUnits(progress.remainingAmountMinor, currency)} left
                to reach this target.
              </>
            )}
          </p>
        </div>
      ) : (
        <div className="mt-4 rounded-xl border border-dashed border-border bg-secondary/25 px-4 py-5">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <AlertCircle className="size-4 text-muted-foreground" aria-hidden="true" />
            No target set
          </p>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Add a target to track progress toward this wallet&apos;s goal.
          </p>
        </div>
      )}
    </section>
  );
}
