"use client";

import { useState } from "react";
import {
  AlertCircle,
  FileSpreadsheet,
  FileText,
  ReceiptText,
} from "lucide-react";
import { inputClass } from "@/components/auth/form-controls";
import { Button } from "@/components/ui/button";
import { ButtonAnchor } from "@/components/ui/button-link";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MAX_STATEMENT_RANGE_DAYS,
  isValidDateOnly,
  statementRangeDayCount,
} from "@/lib/transactions/date-only";
import {
  statementHref,
  type StatementFormat,
} from "@/lib/transactions/filters";
import { cn } from "@/lib/utils";

function validateStatementDates(from: string, to: string) {
  const trimmedFrom = from.trim();
  const trimmedTo = to.trim();
  let fromError: string | null = null;
  let toError: string | null = null;

  if (!trimmedFrom) {
    fromError = "Choose a start date.";
  } else if (!isValidDateOnly(trimmedFrom)) {
    fromError = "Choose a valid start date.";
  }

  if (!trimmedTo) {
    toError = "Choose an end date.";
  } else if (!isValidDateOnly(trimmedTo)) {
    toError = "Choose a valid end date.";
  }

  if (!fromError && !toError) {
    if (trimmedFrom > trimmedTo) {
      toError = "End date must be on or after start date.";
    } else if (
      statementRangeDayCount(trimmedFrom, trimmedTo) >
      MAX_STATEMENT_RANGE_DAYS
    ) {
      toError = "Choose a date range of up to 366 days.";
    }
  }

  return { fromError, toError, valid: !fromError && !toError };
}

function StatementButton({
  format,
  href,
  valid,
}: {
  format: StatementFormat;
  href: string;
  valid: boolean;
}) {
  const label = format === "csv" ? "Download CSV" : "Download PDF";
  const Icon = format === "csv" ? FileSpreadsheet : FileText;
  if (!valid) {
    return (
      <Button
        type="button"
        variant="outline"
        disabled
        className="h-11 w-full justify-center rounded-xl px-4 text-[0.875rem] font-semibold sm:w-auto"
      >
        <Icon aria-hidden="true" />
        {label}
      </Button>
    );
  }
  return (
    <ButtonAnchor
      href={href}
      download
      className="h-11 w-full justify-center rounded-xl px-4 text-[0.875rem] font-semibold sm:w-auto"
    >
      <Icon aria-hidden="true" />
      {label}
    </ButtonAnchor>
  );
}

export function StatementDownloadCard({
  defaultFrom,
  defaultTo,
}: {
  defaultFrom: string;
  defaultTo: string;
}) {
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const validation = validateStatementDates(from, to);
  const validFrom = toValidDateOnly(from);
  const validTo = toValidDateOnly(to);

  return (
    <section
      id="statement-download"
      aria-labelledby="statement-download-heading"
      className="scroll-mt-24 rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="statement-download-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Download statement
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Every transaction in the date range, generated from your ledger
            records. Totals reconcile with your history.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <ReceiptText className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label
            htmlFor="statement-from"
            className="text-[0.8125rem] font-medium text-foreground"
          >
            Statement from
          </Label>
          <Input
            id="statement-from"
            name="statement-from"
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            aria-invalid={validation.fromError ? true : undefined}
            aria-describedby={
              validation.fromError ? "statement-from-error" : "statement-range-hint"
            }
            className={cn(
              inputClass,
              validation.fromError && "border-destructive",
            )}
          />
          {validation.fromError ? (
            <p
              id="statement-from-error"
              className="text-[0.8125rem] text-destructive"
            >
              {validation.fromError}
            </p>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label
            htmlFor="statement-to"
            className="text-[0.8125rem] font-medium text-foreground"
          >
            Statement to
          </Label>
          <Input
            id="statement-to"
            name="statement-to"
            type="date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
            aria-invalid={validation.toError ? true : undefined}
            aria-describedby={
              validation.toError ? "statement-to-error" : "statement-range-hint"
            }
            className={cn(
              inputClass,
              validation.toError && "border-destructive",
            )}
          />
          {validation.toError ? (
            <p
              id="statement-to-error"
              className="text-[0.8125rem] text-destructive"
            >
              {validation.toError}
            </p>
          ) : null}
        </div>
      </div>

      <p
        id="statement-range-hint"
        className="mt-3 text-[0.75rem] leading-relaxed text-muted-foreground"
      >
        Uses UTC calendar days. Choose a range of up to 366 days.
      </p>

      {!validation.valid ? (
        <p
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-[0.8125rem] leading-relaxed text-destructive"
        >
          <AlertCircle
            className="mt-0.5 size-4 shrink-0"
            aria-hidden="true"
          />
          Fix the statement dates before downloading.
        </p>
      ) : null}

      <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <StatementButton
          format="csv"
          href={statementHref(validFrom, validTo, "csv")}
          valid={validation.valid}
        />
        <StatementButton
          format="pdf"
          href={statementHref(validFrom, validTo, "pdf")}
          valid={validation.valid}
        />
      </div>
    </section>
  );
}

function toValidDateOnly(value: string): string {
  const trimmed = value.trim();
  return isValidDateOnly(trimmed) ? trimmed : "";
}
