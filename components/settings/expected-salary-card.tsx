"use client";

import { useState } from "react";
import { CalendarDays, Loader2 } from "lucide-react";
import {
  FormBanner,
  FormField,
  inputClass,
} from "@/components/auth/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fieldErrors, readApiError } from "@/lib/auth/validation";
import { formatDateOnly } from "@/lib/format/date";
import { expectedSalaryDayUpdateSchema } from "@/lib/profile/validation";
import { settingsCardClass } from "@/lib/ui/surfaces";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";
import { cn } from "@/lib/utils";

interface SavedSalaryDay {
  expectedSalaryDay: number | null;
  nextExpectedSalaryDate: string | null;
}

export function ExpectedSalaryCard({
  initialDay,
  initialNextDate,
}: {
  initialDay: number | null;
  initialNextDate: string | null;
}) {
  const [dayInput, setDayInput] = useState(
    initialDay !== null ? String(initialDay) : "",
  );
  const [savedDay, setSavedDay] = useState<number | null>(initialDay);
  const [nextDate, setNextDate] = useState<string | null>(initialNextDate);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, setPending] = useState<"save" | "clear" | null>(null);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  async function submitDay(
    expectedSalaryDay: number | null,
    action: "save" | "clear",
  ) {
    setPending(action);
    setFormError(null);
    setSuccess(null);
    try {
      const response = await fetch(
        "/api/v1/profile/expected-salary-date",
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ expectedSalaryDay }),
        },
      );
      const body = (await response.json().catch(() => null)) as {
        data?: { profile?: SavedSalaryDay };
        error?: unknown;
      } | null;
      if (!response.ok) {
        const apiError = readApiError(body);
        if (apiError.fields?.expectedSalaryDay) {
          setFieldError(apiError.fields.expectedSalaryDay);
          focusFirstInvalid();
        }
        if (response.status === 401) {
          setFormError(
            "Your session has expired. Sign in again to update your payday.",
          );
        } else {
          setFormError(
            apiError.message ??
              "We couldn't update your expected salary date. Please try again.",
          );
        }
        return;
      }

      const profile = body?.data?.profile;
      if (!profile) {
        setFormError(
          "We couldn't update your expected salary date. Please try again.",
        );
        return;
      }

      setSavedDay(profile.expectedSalaryDay);
      setNextDate(profile.nextExpectedSalaryDate);
      setDayInput(
        profile.expectedSalaryDay !== null
          ? String(profile.expectedSalaryDay)
          : "",
      );
      setFieldError(undefined);
      setSuccess(
        profile.expectedSalaryDay === null
          ? "Expected salary date cleared."
          : "Expected salary date saved. This is an estimate and doesn't confirm salary receipt.",
      );
    } catch {
      setFormError(
        "We couldn't reach PaySplit. Check your connection and try again.",
      );
    } finally {
      setPending(null);
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSuccess(null);
    const trimmed = dayInput.trim();
    if (!trimmed) {
      setFieldError("Enter a day between 1 and 31");
      setFormError("Please check the highlighted fields.");
      focusFirstInvalid();
      return;
    }
    const parsed = expectedSalaryDayUpdateSchema.safeParse({
      expectedSalaryDay: Number(trimmed),
    });
    if (!parsed.success) {
      setFieldError(fieldErrors(parsed.error).expectedSalaryDay);
      setFormError("Please check the highlighted fields.");
      focusFirstInvalid();
      return;
    }
    setFieldError(undefined);
    void submitDay(parsed.data.expectedSalaryDay, "save");
  }

  return (
    <section
      id="payday"
      aria-labelledby="payday-heading"
      className={cn(settingsCardClass, "scroll-mt-24")}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[0.8125rem] font-medium text-muted-foreground">
            Payday
          </p>
          <h2
            id="payday-heading"
            className="mt-1 font-display text-xl font-semibold tracking-[-0.02em] text-foreground sm:text-[1.375rem]"
          >
            Expected salary date
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
            Set the day you usually receive your salary. We use it for date
            estimates only. It never confirms a salary payment or starts a
            split.
          </p>
        </div>
        <span
          className="hidden size-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-primary sm:inline-flex"
          aria-hidden="true"
        >
          <CalendarDays className="size-5" />
        </span>
      </div>

      <div className="mt-5 rounded-2xl border border-border bg-secondary/35 px-4 py-3">
        <p className="text-[0.75rem] font-medium text-muted-foreground">
          Next expected salary date
        </p>
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
          {nextDate ? (
            <>
              <span className="tabular-nums">{formatDateOnly(nextDate)}</span>
              <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.68rem] font-medium text-secondary-foreground">
                Estimate
              </span>
            </>
          ) : (
            <span className="font-medium text-muted-foreground">Not set</span>
          )}
        </p>
      </div>

      <form ref={formRef} onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
        {formError ? <FormBanner variant="error">{formError}</FormBanner> : null}
        {success ? <FormBanner variant="success">{success}</FormBanner> : null}

        <FormField
          id="expectedSalaryDay"
          label="Day of the month"
          error={fieldError}
          hint="Choose a day from 1 to 31. Months without that day use their last day."
        >
          <Input
            id="expectedSalaryDay"
            name="expectedSalaryDay"
            type="number"
            inputMode="numeric"
            min={1}
            max={31}
            step={1}
            placeholder="25"
            value={dayInput}
            onChange={(event) => {
              setDayInput(event.target.value);
              setFieldError(undefined);
              setFormError(null);
              setSuccess(null);
            }}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={
              fieldError ? "expectedSalaryDay-error" : "expectedSalaryDay-hint"
            }
            disabled={pending !== null}
            className={cn(inputClass, "max-w-40")}
          />
        </FormField>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="submit"
            disabled={pending !== null}
            className="h-11 rounded-xl px-5 font-semibold"
          >
            {pending === "save" ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : null}
            {pending === "save" ? "Saving…" : "Save date"}
          </Button>
          {savedDay !== null ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending !== null}
              onClick={() => void submitDay(null, "clear")}
              className="h-11 rounded-xl px-5"
            >
              {pending === "clear" ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : null}
              {pending === "clear" ? "Clearing…" : "Clear date"}
            </Button>
          ) : null}
        </div>
      </form>
    </section>
  );
}
