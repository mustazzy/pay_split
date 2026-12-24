"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Landmark,
  Loader2,
  MoveRight,
  Wallet,
  X,
} from "lucide-react";
import {
  FormBanner,
  FormField,
  inputClass,
} from "@/components/auth/form-controls";
import { Button } from "@/components/ui/button";
import { makeIdempotencyKey, requestApiJson } from "@/lib/api/client";
import {
  formatMinorUnits,
  formatMinorUnitsInput,
  parseMajorUnitsToMinor,
} from "@/lib/format/money";
import type { MoveToSalaryResponse } from "@/lib/wallets/view-types";
import { cn } from "@/lib/utils";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";

type Step = "amount" | "review";

export function WalletMoveToSalary({
  walletId,
  walletName,
  currency,
  initialAvailableBalanceMinor,
}: {
  walletId: string;
  walletName: string;
  currency: string;
  initialAvailableBalanceMinor: number;
}) {
  const router = useRouter();
  const [availableMinor, setAvailableMinor] = useState(
    initialAvailableBalanceMinor,
  );
  const [syncedAvailable, setSyncedAvailable] = useState(
    initialAvailableBalanceMinor,
  );
  if (
    initialAvailableBalanceMinor !== syncedAvailable &&
    availableMinor === syncedAvailable
  ) {
    setSyncedAvailable(initialAvailableBalanceMinor);
    setAvailableMinor(initialAvailableBalanceMinor);
  }

  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("amount");
  const [amountInput, setAmountInput] = useState("");
  const [reviewAmountMinor, setReviewAmountMinor] = useState<number | null>(
    null,
  );
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<MoveToSalaryResponse | null>(null);

  const titleId = useId();
  const descriptionId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const amountInputRef = useRef<HTMLInputElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    if (step === "review") {
      confirmButtonRef.current?.focus();
    } else {
      amountInputRef.current?.focus();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !pending) {
        setOpen(false);
        setError(null);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, step, pending]);

  const openDialog = useCallback(() => {
    setStep("amount");
    setAmountInput("");
    setReviewAmountMinor(null);
    setIdempotencyKey(null);
    setFieldError(null);
    setError(null);
    setOpen(true);
  }, []);

  const closeDialog = useCallback(() => {
    if (pending) return;
    setOpen(false);
    setStep("amount");
    setFieldError(null);
    setError(null);
    setReviewAmountMinor(null);
    setIdempotencyKey(null);
    triggerRef.current?.focus();
  }, [pending]);

  function goToReview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    const parsed = parseMajorUnitsToMinor(amountInput);
    if (!parsed.ok) {
      setFieldError(parsed.error);
      focusFirstInvalid();
      return;
    }
    if (parsed.amountMinor > availableMinor) {
      setFieldError(
        `Enter an amount up to ${formatMinorUnits(availableMinor, currency)} available in this wallet.`,
      );
      focusFirstInvalid();
      return;
    }
    setFieldError(null);
    if (reviewAmountMinor !== parsed.amountMinor || !idempotencyKey) {
      setIdempotencyKey(makeIdempotencyKey("wallet-move"));
    }
    setReviewAmountMinor(parsed.amountMinor);
    setStep("review");
  }

  function backToAmount() {
    if (pending) return;
    setStep("amount");
    setError(null);
    setFieldError(null);
  }

  async function confirmMove() {
    if (pending || reviewAmountMinor === null || !idempotencyKey) return;
    setPending(true);
    setError(null);
    const response = await requestApiJson<MoveToSalaryResponse>(
      `/api/v1/wallets/${walletId}/move-to-salary`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ amountMinor: reviewAmountMinor }),
      },
    );

    if (!response.ok) {
      setPending(false);
      if (response.status === 401) {
        setError(
          "Your session has expired. Sign in again to move wallet funds.",
        );
      } else if (response.code === "IDEMPOTENCY_CONFLICT") {
        setError(
          "This move was already submitted with different details. Close this dialog and start again.",
        );
      } else if (response.code === "KYC_NOT_APPROVED") {
        setError(
          "Verify your identity before moving wallet funds to your salary account.",
        );
      } else {
        setError(response.message);
      }
      return;
    }

    const nextResult = response.data;
    setPending(false);
    setResult(nextResult);
    setAvailableMinor(nextResult.walletBalance.availableBalanceMinor);
    setSyncedAvailable(nextResult.walletBalance.availableBalanceMinor);
    setOpen(false);
    setStep("amount");
    setAmountInput("");
    setReviewAmountMinor(null);
    setIdempotencyKey(null);
    router.refresh();
  }

  return (
    <section
      aria-labelledby="move-to-salary-heading"
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="move-to-salary-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Move to salary account
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Move available funds from this wallet back to your salary account.
            It is an internal move within PaySplit.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <Landmark className="size-[18px]" aria-hidden="true" />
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
              Move completed
            </p>
            <span className="rounded-full bg-success-muted px-2.5 py-1 text-[0.72rem] font-medium text-success">
              Completed
            </span>
          </div>
          <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
            {formatMinorUnits(
              result.movement.amountMinor,
              result.movement.currency,
            )}{" "}
            moved from {walletName} to your salary account.
          </p>
          <dl className="mt-3 grid grid-cols-1 gap-2 text-[0.8125rem] sm:grid-cols-2">
            <div className="rounded-lg border border-border/70 bg-card px-3 py-2">
              <dt className="text-muted-foreground">Wallet available balance</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
                {formatMinorUnits(
                  result.walletBalance.availableBalanceMinor,
                  result.walletBalance.currency,
                )}
              </dd>
            </div>
            <div className="rounded-lg border border-border/70 bg-card px-3 py-2">
              <dt className="text-muted-foreground">
                Salary account available balance
              </dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
                {formatMinorUnits(
                  result.salaryBalance.availableBalanceMinor,
                  result.salaryBalance.currency,
                )}
              </dd>
            </div>
          </dl>
          <p className="mt-2 text-[0.75rem] break-all text-muted-foreground">
            Reference: <span className="font-mono">{result.movement.reference}</span>
          </p>
        </div>
      ) : null}

      <Button
        ref={triggerRef}
        type="button"
        onClick={openDialog}
        disabled={availableMinor <= 0}
        className="mt-4 h-11 rounded-xl px-5 font-semibold"
      >
        <MoveRight aria-hidden="true" />
        Move to salary account
      </Button>
      <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
        {availableMinor > 0
          ? `${formatMinorUnits(availableMinor, currency)} is available to move. You will review the amount before confirming.`
          : "There are no available funds to move right now."}
      </p>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
          <div
            aria-hidden="true"
            onClick={closeDialog}
            className="absolute inset-0 bg-[#071e2d]/45 backdrop-blur-[2px]"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            className="relative z-10 max-h-[90svh] w-full max-w-lg overflow-y-auto rounded-t-[1.5rem] border border-border bg-card p-5 shadow-[0_28px_80px_-36px_rgba(15,50,74,0.45)] sm:rounded-[1.5rem] sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id={titleId}
                  className="font-display text-xl font-semibold tracking-[-0.02em] text-foreground"
                >
                  {step === "amount"
                    ? "Move to salary account"
                    : "Review move"}
                </h2>
                <p
                  id={descriptionId}
                  className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground"
                >
                  {step === "amount"
                    ? "Enter how much you want to move. Nothing moves until you review and confirm."
                    : "Check the details below. Confirming records the move in your ledger immediately."}
                </p>
              </div>
              <button
                type="button"
                onClick={closeDialog}
                disabled={pending}
                aria-label="Close move dialog"
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>

            {step === "amount" ? (
              <form
                ref={formRef}
                onSubmit={goToReview}
                noValidate
                className="mt-5 space-y-4"
              >
                {error ? <FormBanner variant="error">{error}</FormBanner> : null}
                <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3">
                  <p className="text-[0.75rem] text-muted-foreground">
                    Available in {walletName}
                  </p>
                  <p className="mt-1 text-base font-semibold tabular-nums text-foreground">
                    {formatMinorUnits(availableMinor, currency)}
                  </p>
                </div>
                <FormField
                  id="moveAmount"
                  label="Amount"
                  error={fieldError ?? undefined}
                  hint="Use up to the available balance. Whole naira or kobo amounts are accepted."
                  action={
                    <button
                      type="button"
                      onClick={() => {
                        setAmountInput(formatMinorUnitsInput(availableMinor));
                        setFieldError(null);
                      }}
                      className="rounded-md text-[0.75rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      Use full balance
                    </button>
                  }
                >
                  <div className="relative">
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm font-medium text-muted-foreground"
                    >
                      ₦
                    </span>
                    <input
                      ref={amountInputRef}
                      id="moveAmount"
                      name="amount"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0.00"
                      value={amountInput}
                      onChange={(event) => {
                        setAmountInput(event.target.value);
                        setFieldError(null);
                        setError(null);
                      }}
                      aria-invalid={fieldError ? true : undefined}
                      aria-describedby={
                        fieldError ? "moveAmount-error" : "moveAmount-hint"
                      }
                      className={cn(inputClass, "pl-8 tabular-nums")}
                    />
                  </div>
                </FormField>
                <div className="flex flex-col-reverse gap-2.5 pt-1 sm:flex-row sm:justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={closeDialog}
                    disabled={pending}
                    className="h-11 rounded-xl px-5"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={pending}
                    className="h-11 rounded-xl px-5 font-semibold"
                  >
                    Review move
                    <ArrowRight aria-hidden="true" />
                  </Button>
                </div>
              </form>
            ) : (
              <div className="mt-5">
                {reviewAmountMinor !== null ? (
                  <dl className="grid gap-3">
                    <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-secondary/35 px-4 py-3">
                      <dt className="flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
                        <Wallet className="size-4" aria-hidden="true" />
                        From
                      </dt>
                      <dd className="text-right text-sm font-semibold text-foreground">
                        {walletName}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-secondary/35 px-4 py-3">
                      <dt className="flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
                        <Landmark className="size-4" aria-hidden="true" />
                        To
                      </dt>
                      <dd className="text-right text-sm font-semibold text-foreground">
                        Salary account
                      </dd>
                    </div>
                    <div className="rounded-xl border border-brand-blue-100 bg-brand-blue-50 px-4 py-3.5">
                      <dt className="text-[0.75rem] font-medium text-muted-foreground">
                        Amount to move
                      </dt>
                      <dd className="mt-1 font-display text-2xl leading-none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
                        {formatMinorUnits(reviewAmountMinor, currency)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-secondary/35 px-4 py-3">
                      <dt className="text-[0.8125rem] text-muted-foreground">
                        Available after move
                      </dt>
                      <dd className="text-right text-sm font-semibold tabular-nums text-foreground">
                        {formatMinorUnits(
                          Math.max(0, availableMinor - reviewAmountMinor),
                          currency,
                        )}
                      </dd>
                    </div>
                  </dl>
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

                <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-between">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={backToAmount}
                    disabled={pending}
                    className="h-11 rounded-xl px-5"
                  >
                    <ArrowLeft aria-hidden="true" />
                    Back
                  </Button>
                  <Button
                    ref={confirmButtonRef}
                    type="button"
                    onClick={() => void confirmMove()}
                    disabled={pending}
                    className="h-11 rounded-xl px-5 font-semibold"
                  >
                    {pending ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Check aria-hidden="true" />
                    )}
                    {pending ? "Moving funds…" : "Confirm move"}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
