import Link from "next/link";
import {
  ChevronDown,
  Download,
  ListChecks,
  ListFilter,
  ReceiptText,
  Search,
  ShieldCheck,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { ButtonAnchor, ButtonLink } from "@/components/ui/button-link";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import {
  transactionDefaultDescription,
  transactionTypeLabel,
} from "@/lib/transactions/display";
import {
  TRANSACTION_STATUS_FILTERS,
  TRANSACTION_TYPE_FILTERS,
  transactionListHref,
  type TransactionFilters,
} from "@/lib/transactions/filters";
import type {
  TransactionListView,
  TransactionSummaryView,
} from "@/lib/transactions/view-types";
import { cn } from "@/lib/utils";
import { StatementDownloadCard } from "./statement-download-card";
import {
  TransactionStatusBadge,
  TransactionTypeIcon,
  transactionSignedAmount,
} from "./transaction-visuals";

const fieldClass =
  "h-12 w-full rounded-xl border border-input bg-card px-3.5 text-base text-foreground shadow-[inset_0_1px_0_rgba(15,50,74,0.04)] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/20 md:text-[0.95rem]";

function filtersAreActive(filters: TransactionFilters): boolean {
  return (
    filters.type !== "all" ||
    filters.status !== "all" ||
    filters.search.trim().length > 0 ||
    Boolean(filters.from) ||
    Boolean(filters.to)
  );
}

function transactionRoute(transaction: TransactionSummaryView): string | null {
  const source = transaction.source?.name;
  const destination = transaction.destination?.name;
  if (source && destination) return `From ${source} to ${destination}`;
  if (destination) return `To ${destination}`;
  if (source) return `From ${source}`;
  return null;
}

function SelectField({
  id,
  label,
  name,
  defaultValue,
  options,
}: {
  id: string;
  label: string;
  name: string;
  defaultValue: string;
  options: ReadonlyArray<{ key: string; label: string }>;
}) {
  return (
    <div className="space-y-2">
      <label
        htmlFor={id}
        className="block text-[0.8125rem] font-medium text-foreground"
      >
        {label}
      </label>
      <div className="relative">
        <select
          id={id}
          name={name}
          defaultValue={defaultValue}
          className={cn(fieldClass, "appearance-none pr-10")}
        >
          {options.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
      </div>
    </div>
  );
}

function TransactionFilterForm({
  filters,
  filtersActive,
}: {
  filters: TransactionFilters;
  filtersActive: boolean;
}) {
  return (
    <section
      aria-labelledby="transaction-filters-heading"
      className="mt-6 rounded-[1.25rem] border border-border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex size-9 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
            <ListFilter className="size-[17px]" aria-hidden="true" />
          </span>
          <h2
            id="transaction-filters-heading"
            className="font-display text-base font-semibold tracking-[-0.02em] text-foreground"
          >
            Search and filter
          </h2>
        </div>
        {filtersActive ? (
          <Link
            href="/transactions"
            className="inline-flex min-h-11 items-center rounded-lg px-2 text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Clear filters
          </Link>
        ) : null}
      </div>

      <form
        action="/transactions"
        method="get"
        role="search"
        aria-label="Filter transactions"
        className="mt-4 space-y-4"
      >
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
          <div className="space-y-2 sm:col-span-2">
            <label
              htmlFor="transaction-search"
              className="block text-[0.8125rem] font-medium text-foreground"
            >
              Search
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                id="transaction-search"
                name="search"
                type="search"
                maxLength={100}
                defaultValue={filters.search}
                placeholder="Description or reference"
                className={cn(fieldClass, "pl-10")}
              />
            </div>
          </div>

          <SelectField
            id="transaction-type"
            label="Type"
            name="type"
            defaultValue={filters.type}
            options={TRANSACTION_TYPE_FILTERS}
          />
          <SelectField
            id="transaction-status"
            label="Status"
            name="status"
            defaultValue={filters.status}
            options={TRANSACTION_STATUS_FILTERS}
          />

          <div className="space-y-2">
            <label
              htmlFor="transaction-from"
              className="block text-[0.8125rem] font-medium text-foreground"
            >
              From
            </label>
            <input
              id="transaction-from"
              name="from"
              type="date"
              defaultValue={filters.from}
              className={fieldClass}
            />
          </div>
          <div className="space-y-2">
            <label
              htmlFor="transaction-to"
              className="block text-[0.8125rem] font-medium text-foreground"
            >
              To
            </label>
            <input
              id="transaction-to"
              name="to"
              type="date"
              defaultValue={filters.to}
              className={fieldClass}
            />
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[0.75rem] leading-relaxed text-muted-foreground">
            Search matches descriptions and references. Dates use UTC calendar
            days.
          </p>
          <button
            type="submit"
            className={cn(
              buttonVariants(),
              "h-11 rounded-xl px-5 text-[0.875rem] font-semibold",
            )}
          >
            Apply filters
          </button>
        </div>
      </form>
    </section>
  );
}

function TransactionRow({
  transaction,
  filters,
}: {
  transaction: TransactionSummaryView;
  filters: TransactionFilters;
}) {
  const titleId = `transaction-${transaction.id}-title`;
  const typeLabel = transactionTypeLabel(transaction.type);
  const timestamp = formatTimestamp(transaction.createdAt);
  const route = transactionRoute(transaction);
  const mutedAmount =
    transaction.status === "failed" || transaction.status === "reversed";
  const detailHref = transactionListHref(filters, {
    transactionId: transaction.id,
  });
  const receiptHref = transactionListHref(filters, {
    transactionId: transaction.id,
    receipt: true,
  });

  return (
    <li className="py-5 first:pt-0 last:pb-0">
      <article aria-labelledby={titleId}>
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
            <TransactionTypeIcon type={transaction.type} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id={titleId}
                    className="font-display text-lg leading-snug font-semibold tracking-[-0.02em] text-foreground"
                  >
                    {typeLabel}
                  </h2>
                  <TransactionStatusBadge status={transaction.status} />
                </div>
                <p className="mt-1.5 text-[0.8125rem] tabular-nums text-muted-foreground">
                  {timestamp}
                </p>
                <p className="mt-0.5 text-[0.75rem] break-all text-muted-foreground">
                  Ref {transaction.reference}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p
                  className={cn(
                    "font-display text-lg leading-snug font-semibold tracking-[-0.02em] tabular-nums",
                    mutedAmount ? "text-muted-foreground" : "text-foreground",
                  )}
                >
                  {transactionSignedAmount(transaction)}
                </p>
                {transaction.feeMinor > 0 ? (
                  <p className="mt-0.5 text-[0.72rem] tabular-nums text-muted-foreground">
                    Fee {formatMinorUnits(transaction.feeMinor, transaction.currency)}
                  </p>
                ) : null}
              </div>
            </div>

            <p className="mt-2 text-[0.875rem] leading-relaxed text-foreground/80">
              {transaction.description ??
                transactionDefaultDescription(transaction.type)}
            </p>

            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.75rem] text-muted-foreground">
              {route ? <span>{route}</span> : null}
              {transaction.category ? (
                <span className="rounded-full bg-secondary px-2 py-0.5 font-medium text-secondary-foreground">
                  {transaction.category}
                </span>
              ) : null}
              {transaction.relatedSplitRule ? (
                <span>Rule: {transaction.relatedSplitRule.name}</span>
              ) : null}
            </div>

            {transaction.status !== "succeeded" && transaction.statusMessage ? (
              <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
                {transaction.statusMessage}
              </p>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <ButtonLink
                href={detailHref}
                variant="outline"
                aria-label={`View details for ${typeLabel} on ${timestamp}`}
                className="h-11 rounded-xl px-4"
              >
                View details
              </ButtonLink>
              {transaction.receiptAvailable ? (
                <ButtonLink
                  href={receiptHref}
                  variant="ghost"
                  aria-label={`Open receipt for ${typeLabel} on ${timestamp}`}
                  className="h-11 rounded-xl px-4"
                >
                  <ReceiptText aria-hidden="true" />
                  Receipt
                </ButtonLink>
              ) : null}
            </div>
          </div>
        </div>
      </article>
    </li>
  );
}

export function TransactionsList({
  list,
  filters,
  statementDefaults,
}: {
  list: TransactionListView;
  filters: TransactionFilters;
  statementDefaults: { from: string; to: string };
}) {
  const { transactions, pagination } = list;
  const filtersActive = filtersAreActive(filters);
  const { offset, limit, total } = pagination;
  const currentPage = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const firstResult = total === 0 ? 0 : Math.min(offset + 1, total);
  const lastResult = Math.min(offset + transactions.length, total);
  const previousOffset = Math.max(0, offset - limit);
  const nextOffset = offset + limit;
  const resultCount = total === 1 ? "transaction" : "transactions";
  const resultsStatus =
    total === 0
      ? "No transactions found"
      : transactions.length === 0
        ? `Showing 0 of ${total} ${resultCount}`
        : `Showing ${firstResult} to ${lastResult} of ${total} ${resultCount}`;

  return (
    <div className="max-w-6xl">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-muted-foreground">
            Transactions
          </p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
            Transaction history
          </h1>
          <p className="mt-3 max-w-xl text-[0.95rem] leading-relaxed text-muted-foreground">
            Review every salary credit, wallet move, transfer, and fee. Open a
            record for its full trail, or download a receipt or statement.
          </p>
        </div>
        <ButtonAnchor
          href="#statement-download"
          variant="outline"
          className="h-12 rounded-xl px-5 text-[0.95rem]"
        >
          <Download aria-hidden="true" />
          Download statement
        </ButtonAnchor>
      </header>

      <TransactionFilterForm
        filters={filters}
        filtersActive={filtersActive}
      />

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-[0.8125rem] text-muted-foreground">
          {resultsStatus}
        </p>
        {filtersActive ? (
          <Link
            href="/transactions"
            className="inline-flex min-h-11 items-center rounded-lg px-2 text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Clear filters
          </Link>
        ) : null}
      </div>

      <div className="mt-3 grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start">
        <section
          aria-labelledby="transaction-results-heading"
          className="min-w-0 rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
        >
          <h2 id="transaction-results-heading" className="sr-only">
            Transaction results
          </h2>
          {transactions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-secondary/25 px-5 py-9 text-center">
              <span className="mx-auto inline-flex size-12 items-center justify-center rounded-xl bg-card text-primary">
                <ListChecks className="size-5" aria-hidden="true" />
              </span>
              <h3 className="mt-4 font-display text-xl font-semibold tracking-[-0.02em] text-foreground">
                {filtersActive
                  ? "No transactions match these filters"
                  : total > 0
                    ? "No transactions on this page"
                    : "No transactions yet"}
              </h3>
              <p className="mx-auto mt-2 max-w-md text-[0.95rem] leading-relaxed text-muted-foreground">
                {filtersActive
                  ? "Try a different type, status, date range, or search term, or clear the filters to see all transactions."
                  : total > 0
                    ? "This page is past the end of your transaction history. Return to the latest records."
                    : "When salary arrives, you move money to a wallet, or a split runs, each ledger entry will appear here with its receipt when one is available."}
              </p>
              {filtersActive ? (
                <ButtonLink
                  href="/transactions"
                  className="mt-6 h-11 rounded-xl px-5 font-semibold"
                >
                  Clear filters
                </ButtonLink>
              ) : total > 0 ? (
                <ButtonLink
                  href="/transactions"
                  className="mt-6 h-11 rounded-xl px-5 font-semibold"
                >
                  Back to latest transactions
                </ButtonLink>
              ) : (
                <ButtonLink
                  href="/dashboard"
                  className="mt-6 h-11 rounded-xl px-5 font-semibold"
                >
                  Go to dashboard
                </ButtonLink>
              )}
            </div>
          ) : (
            <ol className="divide-y divide-border/70">
              {transactions.map((transaction) => (
                <TransactionRow
                  key={transaction.id}
                  transaction={transaction}
                  filters={filters}
                />
              ))}
            </ol>
          )}
        </section>

        <aside className="flex min-w-0 flex-col gap-6">
          <StatementDownloadCard
            defaultFrom={statementDefaults.from}
            defaultTo={statementDefaults.to}
          />
          <section
            aria-label="About your records"
            className="rounded-[1.25rem] border border-dashed border-border bg-secondary/20 p-5"
          >
            <p className="flex items-start gap-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
              <ShieldCheck
                className="mt-0.5 size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              Every entry is stored once in the ledger. Reversals keep the
              original record visible, and receipts and statements are
              generated from the same ledger data.
            </p>
          </section>
        </aside>
      </div>

      {total > 0 ? (
        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[0.8125rem] tabular-nums text-muted-foreground">
            Page {currentPage} of {totalPages}
          </p>
          <nav aria-label="Transaction pages" className="flex gap-2">
            {offset > 0 ? (
              <ButtonLink
                href={transactionListHref(filters, {
                  offset: previousOffset,
                })}
                variant="outline"
                className="h-11 rounded-xl px-4"
              >
                Previous
              </ButtonLink>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled
                className="h-11 rounded-xl px-4"
              >
                Previous
              </Button>
            )}
            {pagination.hasMore ? (
              <ButtonLink
                href={transactionListHref(filters, { offset: nextOffset })}
                variant="outline"
                className="h-11 rounded-xl px-4"
              >
                Next
              </ButtonLink>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled
                className="h-11 rounded-xl px-4"
              >
                Next
              </Button>
            )}
          </nav>
        </div>
      ) : null}
    </div>
  );
}
