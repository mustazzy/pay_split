"use client";

import { useEffect, useId, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  Loader2,
  RotateCw,
  X,
} from "lucide-react";
import { FormBanner } from "@/components/auth/form-controls";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { Skeleton } from "@/components/ui/skeleton";
import { requestApiJson } from "@/lib/api/client";
import { beneficiaryCategoryLabel } from "@/lib/beneficiaries/display";
import {
  ACTIVATION_BLOCKER_MESSAGES,
  destinationTypeLabel,
} from "@/lib/split-rules/display";
import type {
  SplitRuleDetailView,
  SplitRulePreviewView,
  SplitRuleView,
} from "@/lib/split-rules/view-types";
import { walletCategoryLabel, ruleMethodSummary } from "@/lib/wallets/display";
import { SplitRuleDialog } from "./split-rule-dialog";

export function ReviewActivateRuleDialog({
  rule,
  onClose,
  onActivated,
}: {
  rule: SplitRuleView;
  onClose: () => void;
  onActivated: (rule: SplitRuleDetailView) => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const [preview, setPreview] = useState<SplitRulePreviewView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void requestApiJson<{ preview?: SplitRulePreviewView }>(
      `/api/v1/split-rules/${rule.id}/preview`,
    ).then((response) => {
      if (cancelled) return;
      setLoading(false);
      if (!response.ok) {
        setPreview(null);
        setError(
          response.status === 401
            ? "Your session has expired. Sign in again to review this rule."
            : response.message,
        );
        return;
      }
      if (!response.data.preview) {
        setPreview(null);
        setError("We got an unexpected response. Please try again.");
        return;
      }
      setPreview(response.data.preview);
    });
    return () => {
      cancelled = true;
    };
  }, [rule.id, attempt]);

  async function activate() {
    if (busy || !preview?.activation.canActivate) return;
    setBusy(true);
    setError(null);
    const response = await requestApiJson<{ rule?: SplitRuleDetailView }>(
      `/api/v1/split-rules/${rule.id}/activate`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      },
    );

    if (!response.ok) {
      setBusy(false);
      setError(
        response.status === 401
          ? "Your session has expired. Sign in again to activate this rule."
          : response.message,
      );
      return;
    }

    const activated = response.data.rule;
    if (!activated?.id) {
      setBusy(false);
      setError(
        "The rule was activated, but we couldn't load it. Check the split rules page.",
      );
      return;
    }

    setBusy(false);
    onActivated(activated);
  }

  const destination = preview?.review.destination ?? null;
  const destinationCategory = destination
    ? destination.type === "wallet"
      ? walletCategoryLabel(destination.category)
      : beneficiaryCategoryLabel(destination.category)
    : null;
  const destinationHint = destination
    ? destination.type === "beneficiary" &&
      destination.bankName &&
      destination.accountNumberMasked
      ? `${destination.bankName} · ${destination.accountNumberMasked}`
      : destinationCategory
    : null;
  const showStatusMessage =
    preview?.activation.message &&
    !preview.activation.blockers.includes("KYC_NOT_APPROVED");

  return (
    <SplitRuleDialog
      labelledBy={titleId}
      describedBy={descriptionId}
      pending={busy}
      onClose={onClose}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id={titleId}
            className="font-display text-xl font-semibold tracking-[-0.02em] text-foreground"
          >
            Review and activate rule
          </h2>
          <p
            id={descriptionId}
            className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground"
          >
            Check the rule details before turning it on.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          aria-label="Close review dialog"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>

      {loading ? (
        <div
          aria-busy="true"
          aria-live="polite"
          className="mt-5 space-y-3"
        >
          <span className="sr-only">Loading rule preview…</span>
          <Skeleton className="h-20 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-11 w-32 rounded-xl" />
        </div>
      ) : null}

      {!loading && preview ? (
        <>
          <dl className="mt-5 divide-y divide-border/70 rounded-xl border border-border">
            <div className="px-4 py-3">
              <dt className="text-[0.75rem] font-medium text-muted-foreground">
                Rule name
              </dt>
              <dd className="mt-1 text-sm font-semibold text-foreground">
                {preview.review.ruleName}
              </dd>
            </div>
            <div className="px-4 py-3">
              <dt className="text-[0.75rem] font-medium text-muted-foreground">
                Destination
              </dt>
              <dd className="mt-1 text-sm font-semibold text-foreground">
                {destination
                  ? `${destinationTypeLabel(destination.type)} · ${destination.name}`
                  : "Destination unavailable"}
              </dd>
              {destinationHint ? (
                <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                  {destinationHint}
                </p>
              ) : null}
            </div>
            <div className="grid gap-4 px-4 py-3 sm:grid-cols-2">
              <div>
                <dt className="text-[0.75rem] font-medium text-muted-foreground">
                  Allocation
                </dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                  {ruleMethodSummary(
                    preview.review.allocationMethod,
                    preview.review.allocationValue,
                    destination?.currency ?? "NGN",
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-[0.75rem] font-medium text-muted-foreground">
                  Priority
                </dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                  Priority {preview.review.priority}
                </dd>
                <p className="mt-0.5 text-[0.75rem] text-muted-foreground">
                  Lower numbers run first.
                </p>
              </div>
            </div>
          </dl>

          {preview.activation.canActivate ? (
            <div
              role="status"
              className="mt-4 rounded-xl border border-success/25 bg-success-muted/60 px-4 py-3.5"
            >
              <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Check className="size-4 text-success" aria-hidden="true" />
                Ready to activate
              </p>
              <p className="mt-1.5 text-[0.8125rem] leading-relaxed text-muted-foreground">
                This rule will be used on future salary splits, including Run
                Now. You can pause it at any time.
              </p>
            </div>
          ) : (
            <div className="mt-4 rounded-xl border border-warning/30 bg-warning-muted/60 px-4 py-3.5">
              <p className="text-sm font-semibold text-foreground">
                This rule cannot be activated yet
              </p>
              <ul className="mt-2 space-y-1.5 text-[0.8125rem] leading-relaxed text-muted-foreground">
                {preview.activation.blockers.map((blocker) => (
                  <li key={blocker} className="flex items-start gap-2">
                    <AlertCircle
                      className="mt-0.5 size-4 shrink-0 text-warning"
                      aria-hidden="true"
                    />
                    <span>{ACTIVATION_BLOCKER_MESSAGES[blocker]}</span>
                  </li>
                ))}
              </ul>
              {showStatusMessage ? (
                <p className="mt-2 text-[0.8125rem] leading-relaxed text-foreground">
                  {preview.activation.message}
                </p>
              ) : null}
              {preview.activation.nextStep ? (
                <p className="mt-2 text-[0.8125rem] leading-relaxed font-medium text-foreground">
                  Next step: {preview.activation.nextStep}
                </p>
              ) : null}
              {preview.activation.blockers.includes("KYC_NOT_APPROVED") ? (
                <ButtonLink
                  href="/onboarding/identity"
                  variant="outline"
                  className="mt-3 h-11 rounded-xl px-4"
                >
                  Complete verification
                  <ArrowRight className="size-4" aria-hidden="true" />
                </ButtonLink>
              ) : null}
            </div>
          )}
        </>
      ) : null}

      {error ? (
        <div className="mt-4">
          {!loading && !preview ? (
            <FormBanner
              variant="error"
              action={
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setLoading(true);
                    setError(null);
                    setPreview(null);
                    setAttempt((current) => current + 1);
                  }}
                  className="h-10 rounded-xl px-4"
                >
                  <RotateCw aria-hidden="true" />
                  Try again
                </Button>
              }
            >
              {error}
            </FormBanner>
          ) : (
            <p
              role="alert"
              className="flex items-start gap-2 text-sm text-destructive"
            >
              <AlertCircle
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              {error}
            </p>
          )}
        </div>
      ) : null}

      <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={busy}
          className="h-11 rounded-xl px-5"
        >
          Cancel
        </Button>
        <Button
          type="button"
          onClick={() => void activate()}
          disabled={
            loading || busy || !preview?.activation.canActivate
          }
          className="h-11 rounded-xl px-5 font-semibold"
        >
          {busy ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <Check aria-hidden="true" />
          )}
          {busy ? "Activating rule…" : "Activate rule"}
        </Button>
      </div>
    </SplitRuleDialog>
  );
}
