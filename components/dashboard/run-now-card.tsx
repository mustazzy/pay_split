"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Check,
  Loader2,
  Play,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { readApiError } from "@/lib/auth/validation";
import { formatMinorUnits } from "@/lib/format/money";
import type {
  DashboardRunNowBlocker,
  DashboardRunNowExecution,
  DashboardRunNowPreview,
  DashboardRunNowView,
} from "@/lib/dashboard/view-types";
import { cn } from "@/lib/utils";
import { StatusBadge, type StatusBadgeTone } from "./status-badge";

interface ApiFailure {
  ok: false;
  status: number;
  message: string;
  code?: string;
}

type ApiResult<T> = { ok: true; data: T } | ApiFailure;

async function requestJson<T>(
  url: string,
  init?: RequestInit,
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = init ? await fetch(url, init) : await fetch(url);
  } catch {
    return {
      ok: false,
      status: 0,
      message:
        "We couldn't reach PaySplit. Check your connection and try again.",
    };
  }

  const body = (await response.json().catch(() => null)) as {
    data?: T;
    error?: { message?: string; code?: string };
  } | null;

  if (!response.ok) {
    const apiError = readApiError(body);
    return {
      ok: false,
      status: response.status,
      code: apiError.code,
      message:
        apiError.message ??
        "Something went wrong on our side. Please try again.",
    };
  }

  if (!body || typeof body !== "object" || body.data === undefined) {
    return {
      ok: false,
      status: response.status,
      message: "We got an unexpected response. Please try again.",
    };
  }

  return { ok: true, data: body.data };
}

function makeIdempotencyKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `run-now-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function statusLabel(status: DashboardRunNowExecution["status"]): string {
  switch (status) {
    case "successful":
      return "Split completed";
    case "partially_completed":
      return "Split partially completed";
    case "failed":
      return "Split failed";
    case "processing":
      return "Split processing";
    case "pending":
      return "Split pending";
  }
}

function statusTone(status: DashboardRunNowExecution["status"]): StatusBadgeTone {
  switch (status) {
    case "successful":
      return "success";
    case "failed":
      return "danger";
    case "pending":
    case "processing":
    case "partially_completed":
      return "warning";
  }
}

function blockerMessage(
  blockers: DashboardRunNowBlocker[],
  message: string | null,
): string {
  if (blockers.includes("KYC_NOT_APPROVED")) {
    return "Identity verification must be approved before you can run a split.";
  }
  if (blockers.includes("NO_ACTIVE_RULES")) {
    return "Add and activate a split rule to run a manual split.";
  }
  if (blockers.includes("NO_AVAILABLE_FUNDS")) {
    return "There are no available unallocated funds in your salary account right now.";
  }
  return message ?? "Run Now is not available for this account right now.";
}

function skipReasonLabel(
  reason: DashboardRunNowPreview["allocations"][number]["skipReason"],
): string {
  if (reason === "insufficient_funds") return "Insufficient funds";
  if (reason === "zero_amount") return "Zero amount";
  return "Skipped";
}

export function RunNowCard({
  initialView,
}: {
  initialView: DashboardRunNowView;
}) {
  const router = useRouter();
  const [view, setView] = useState(initialView);
  const [syncedInitialView, setSyncedInitialView] = useState(initialView);
  if (initialView !== syncedInitialView) {
    setSyncedInitialView(initialView);
    setView(initialView);
  }
  const [busy, setBusy] = useState<"preview" | "confirm" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<DashboardRunNowPreview | null>(null);
  const [result, setResult] = useState<DashboardRunNowExecution | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const dialogTitleId = useId();
  const dialogDescriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!dialogOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    confirmButtonRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && busy !== "confirm") {
        setDialogOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [dialogOpen, busy]);

  const openReview = useCallback(async () => {
    setBusy("preview");
    setError(null);
    setResult(null);
    const response = await requestJson<{ preview: DashboardRunNowPreview }>(
      "/api/v1/splits/run-now/preview",
    );

    if (!response.ok) {
      setBusy(null);
      setError(
        response.status === 401
          ? "Your session has expired. Sign in again to continue."
          : response.message,
      );
      return;
    }

    const nextPreview = response.data.preview;
    setBusy(null);
    if (!nextPreview.canRun) {
      setPreview(null);
      setView((current) => ({
        ...current,
        eligible: false,
        blockers: nextPreview.blockers,
        message: nextPreview.message,
        availableBalanceMinor: nextPreview.availableBalanceMinor,
        totalRequestedMinor: nextPreview.totalRequestedMinor,
        totalAllocatedMinor: nextPreview.totalAllocatedMinor,
        remainderMinor: nextPreview.remainderMinor,
        allocationCount: nextPreview.allocations.length,
      }));
      setError(null);
      return;
    }

    setPreview(nextPreview);
    setDialogOpen(true);
  }, []);

  const confirmRun = useCallback(async () => {
    if (!preview || !preview.reviewToken) return;
    setBusy("confirm");
    setError(null);
    const response = await requestJson<{
      execution: DashboardRunNowExecution;
    }>("/api/v1/splits/run-now", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "Idempotency-Key": makeIdempotencyKey(),
      },
      body: JSON.stringify({
        confirm: true,
        reviewToken: preview.reviewToken,
        expectedPoolMinor: preview.poolMinor,
        expectedTotalAllocatedMinor: preview.totalAllocatedMinor,
      }),
    });

    if (!response.ok) {
      setBusy(null);
      setError(
        response.status === 401
          ? "Your session has expired. Sign in again to continue."
          : response.code === "IDEMPOTENCY_CONFLICT" ||
              response.code === "SPLIT_REVIEW_STALE"
            ? "Your salary funds changed since you reviewed this plan. Close this dialog and review again."
            : response.message,
      );
      return;
    }

    setBusy(null);
    setDialogOpen(false);
    setPreview(null);
    setResult(response.data.execution);
    router.refresh();
  }, [preview, router]);

  function closeDialog() {
    if (busy === "confirm") return;
    setDialogOpen(false);
    setError(null);
    triggerRef.current?.focus();
  }

  const blocked = !view.eligible;
  const blockerCopy = blockerMessage(view.blockers, view.message);
  const isKycBlocked = view.blockers.includes("KYC_NOT_APPROVED");
  const isNoRules = view.blockers.includes("NO_ACTIVE_RULES");
  const isNoFunds = view.blockers.includes("NO_AVAILABLE_FUNDS");

  return (
    <section
      aria-labelledby="run-now-heading"
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="run-now-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Run Now
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Allocate unallocated salary funds using your active split rules.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <Play className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      {result ? (
        <div
          role="status"
          className="mt-4 rounded-xl border border-success/25 bg-success-muted/60 px-4 py-3.5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex size-6 items-center justify-center rounded-full bg-success text-success-foreground">
              <Check className="size-3.5" aria-hidden="true" />
            </span>
            <p className="text-sm font-semibold text-foreground">
              {statusLabel(result.status)}
            </p>
            <StatusBadge tone={statusTone(result.status)}>
              {statusLabel(result.status)}
            </StatusBadge>
          </div>
          <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
            {result.status === "failed"
              ? "No new transfers were completed. Open split history for the recorded details."
              : `${formatMinorUnits(
                  result.allocatedWalletMinor +
                    result.allocatedBeneficiaryMinor,
                  result.currency,
                )} was allocated from ${formatMinorUnits(
                  result.sourceAmountMinor,
                  result.currency,
                )}.`}
            {result.pendingMinor > 0
              ? " Beneficiary transfers that are still pending are not final until they succeed."
              : ""}
          </p>
        </div>
      ) : null}

      {blocked ? (
        <div className="mt-4 rounded-xl border border-border bg-secondary/35 px-4 py-4">
          <p className="text-sm leading-relaxed font-medium text-foreground">
            {blockerCopy}
          </p>
          {!isKycBlocked && view.availableBalanceMinor > 0 ? (
            <p className="mt-1.5 text-[0.8125rem] leading-relaxed text-muted-foreground">
              {formatMinorUnits(
                view.availableBalanceMinor,
                view.currency,
              )}{" "}
              is currently available in your salary account.
            </p>
          ) : null}
          {isNoRules ? (
            <ButtonLink
              href="/split"
              variant="outline"
              className="mt-3 h-11 rounded-xl px-4"
            >
              Set up split rules
              <ArrowRight className="size-4" aria-hidden="true" />
            </ButtonLink>
          ) : isNoFunds ? (
            <ButtonLink
              href="/wallets"
              variant="outline"
              className="mt-3 h-11 rounded-xl px-4"
            >
              View wallets
              <ArrowRight className="size-4" aria-hidden="true" />
            </ButtonLink>
          ) : null}
        </div>
      ) : (
        <>
          <dl className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3">
              <dt className="text-[0.75rem] font-medium text-muted-foreground">
                Available to split
              </dt>
              <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                {formatMinorUnits(
                  view.availableBalanceMinor,
                  view.currency,
                )}
              </dd>
            </div>
            <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3">
              <dt className="text-[0.75rem] font-medium text-muted-foreground">
                Planned allocations
              </dt>
              <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                {formatMinorUnits(view.totalAllocatedMinor, view.currency)}
              </dd>
            </div>
            <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3">
              <dt className="text-[0.75rem] font-medium text-muted-foreground">
                Stays in salary account
              </dt>
              <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                {formatMinorUnits(view.remainderMinor, view.currency)}
              </dd>
            </div>
          </dl>
          <Button
            ref={triggerRef}
            type="button"
            onClick={() => void openReview()}
            disabled={busy !== null}
            className="mt-4 h-11 rounded-xl px-5 font-semibold"
          >
            {busy === "preview" ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Play aria-hidden="true" />
            )}
            Review Run Now
          </Button>
          <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
            You will review the exact allocations before anything moves.
          </p>
        </>
      )}

      {error && !dialogOpen ? (
        <p
          role="alert"
          className="mt-3 flex items-start gap-2 text-sm text-destructive"
        >
          <AlertCircle
            className="mt-0.5 size-4 shrink-0"
            aria-hidden="true"
          />
          {error}
        </p>
      ) : null}

      {dialogOpen && preview ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
          <div
            aria-hidden="true"
            onClick={closeDialog}
            className="absolute inset-0 bg-[#071e2d]/45 backdrop-blur-[2px]"
          />
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={dialogTitleId}
            aria-describedby={dialogDescriptionId}
            className="relative z-10 max-h-[90svh] w-full max-w-lg overflow-y-auto rounded-t-[1.5rem] border border-border bg-card p-5 shadow-[0_28px_80px_-36px_rgba(15,50,74,0.45)] sm:rounded-[1.5rem] sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id={dialogTitleId}
                  className="font-display text-xl font-semibold tracking-[-0.02em] text-foreground"
                >
                  Review Run Now
                </h2>
                <p
                  id={dialogDescriptionId}
                  className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground"
                >
                  Confirm the plan below. Nothing moves until you run the
                  split.
                </p>
              </div>
              <button
                type="button"
                onClick={closeDialog}
                disabled={busy === "confirm"}
                aria-label="Close review dialog"
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>

            <dl className="mt-5 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3">
                <dt className="text-[0.75rem] font-medium text-muted-foreground">
                  Available salary funds
                </dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                  {formatMinorUnits(
                    preview.availableBalanceMinor,
                    preview.currency,
                  )}
                </dd>
              </div>
              <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3">
                <dt className="text-[0.75rem] font-medium text-muted-foreground">
                  Total allocated
                </dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                  {formatMinorUnits(
                    preview.totalAllocatedMinor,
                    preview.currency,
                  )}
                </dd>
              </div>
              <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3">
                <dt className="text-[0.75rem] font-medium text-muted-foreground">
                  Stays in salary account
                </dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                  {formatMinorUnits(
                    preview.remainderMinor,
                    preview.currency,
                  )}
                </dd>
              </div>
              <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3">
                <dt className="text-[0.75rem] font-medium text-muted-foreground">
                  Skipped
                </dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                  {formatMinorUnits(preview.skippedMinor, preview.currency)}
                </dd>
              </div>
            </dl>

            <ul className="mt-4 divide-y divide-border/70 rounded-xl border border-border">
              {preview.allocations.map((allocation) => (
                <li
                  key={allocation.ruleId}
                  className="flex items-start justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {allocation.ruleName}
                    </p>
                    <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                      {allocation.destinationType === "wallet"
                        ? "Wallet"
                        : "Beneficiary"}{" "}
                      · {allocation.destinationName}
                    </p>
                    {allocation.status === "skipped" ? (
                      <p className="mt-1 text-[0.75rem] text-warning">
                        {skipReasonLabel(allocation.skipReason)}
                      </p>
                    ) : null}
                  </div>
                  <div className="shrink-0 text-right">
                    <p
                      className={cn(
                        "text-sm font-semibold tabular-nums",
                        allocation.status === "skipped"
                          ? "text-muted-foreground"
                          : "text-foreground",
                      )}
                    >
                      {formatMinorUnits(
                        allocation.allocatedMinor,
                        preview.currency,
                      )}
                    </p>
                    <StatusBadge
                      tone={
                        allocation.status === "planned" ? "info" : "warning"
                      }
                      className="mt-1"
                    >
                      {allocation.status === "planned" ? "Planned" : "Skipped"}
                    </StatusBadge>
                  </div>
                </li>
              ))}
            </ul>

            {preview.allocatedBeneficiaryMinor > 0 ? (
              <p className="mt-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
                Beneficiary transfers can stay pending until the bank confirms
                them. Pending transfers are not final until they succeed.
              </p>
            ) : null}

            {error ? (
              <p
                role="alert"
                className="mt-3 flex items-start gap-2 text-sm text-destructive"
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
                type="button"
                variant="outline"
                onClick={closeDialog}
                disabled={busy === "confirm"}
                className="h-11 rounded-xl px-5"
              >
                Cancel
              </Button>
              <Button
                ref={confirmButtonRef}
                type="button"
                onClick={() => void confirmRun()}
                disabled={busy !== null}
                className="h-11 rounded-xl px-5 font-semibold"
              >
                {busy === "confirm" ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : (
                  <Play aria-hidden="true" />
                )}
                {busy === "confirm" ? "Running split…" : "Run split now"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
