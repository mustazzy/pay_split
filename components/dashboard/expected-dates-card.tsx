import { CalendarDays } from "lucide-react";
import { ButtonLink } from "@/components/ui/button-link";
import { formatDateOnly } from "@/lib/format/date";
import type { DashboardExpectedDatesView } from "@/lib/dashboard/view-types";

const cardClass =
  "rounded-[1.25rem] border border-border bg-card p-5 sm:p-6";

export function ExpectedDatesCard({
  expectedDates,
}: {
  expectedDates: DashboardExpectedDatesView;
}) {
  const nextDate = expectedDates.nextExpectedSalaryDate;
  const splitDate = expectedDates.nextExpectedSplitDate;

  return (
    <section aria-labelledby="expected-dates-heading" className={cardClass}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="expected-dates-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Expected dates
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Estimates based on your payday preference. These are not confirmed
            salary receipts.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <CalendarDays className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      <dl className="mt-4 grid gap-3">
        <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Expected salary date
          </dt>
          <dd className="mt-1.5 flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
            {nextDate ? (
              <>
                <span className="tabular-nums">{formatDateOnly(nextDate)}</span>
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.68rem] font-medium text-secondary-foreground">
                  Expected
                </span>
              </>
            ) : (
              <span className="font-medium text-muted-foreground">
                Not set
              </span>
            )}
          </dd>
        </div>
        <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Expected split date
          </dt>
          <dd className="mt-1.5 flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
            {splitDate ? (
              <>
                <span className="tabular-nums">{formatDateOnly(splitDate)}</span>
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.68rem] font-medium text-secondary-foreground">
                  Expected
                </span>
              </>
            ) : (
              <span className="font-medium text-muted-foreground">
                Not set
              </span>
            )}
          </dd>
        </div>
      </dl>

      {!nextDate ? (
        <ButtonLink
          href="/settings"
          variant="outline"
          className="mt-4 h-11 rounded-xl px-4"
        >
          Set expected payday
        </ButtonLink>
      ) : null}
    </section>
  );
}
