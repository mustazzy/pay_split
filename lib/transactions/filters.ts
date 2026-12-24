import {
  MAX_STATEMENT_RANGE_DAYS,
  isValidDateOnly,
  statementRangeDayCount,
  utcDateOnly,
  utcMonthStart,
} from "./date-only";
import {
  TRANSACTION_STATUS_LABELS,
  TRANSACTION_TYPE_LABELS,
} from "./display";
import type { TransactionStatus, TransactionType } from "./view-types";

export const TRANSACTIONS_PAGE_SIZE = 20;

export type TransactionTypeFilter = "all" | TransactionType;
export type TransactionStatusFilter = "all" | TransactionStatus;
export type StatementFormat = "csv" | "pdf";

export const TRANSACTION_TYPE_FILTERS: ReadonlyArray<{
  key: TransactionTypeFilter;
  label: string;
}> = [
  { key: "all", label: "All types" },
  ...(
    [
      "salary_received",
      "wallet_allocation",
      "beneficiary_transfer",
      "wallet_to_salary",
      "fee",
      "reversal",
      "refund",
    ] as const
  ).map((type) => ({
    key: type,
    label: TRANSACTION_TYPE_LABELS[type],
  })),
];

export const TRANSACTION_STATUS_FILTERS: ReadonlyArray<{
  key: TransactionStatusFilter;
  label: string;
}> = [
  { key: "all", label: "All statuses" },
  ...(
    ["succeeded", "pending", "processing", "failed", "reversed"] as const
  ).map((status) => ({
    key: status,
    label: TRANSACTION_STATUS_LABELS[status],
  })),
];

export interface TransactionFilters {
  type: TransactionTypeFilter;
  status: TransactionStatusFilter;
  search: string;
  from: string;
  to: string;
  offset: number;
}

export const DEFAULT_TRANSACTION_FILTERS: TransactionFilters = {
  type: "all",
  status: "all",
  search: "",
  from: "",
  to: "",
  offset: 0,
};

function parseOffset(value: string | null | undefined): number {
  if (!value || !/^\d+$/.test(value)) return 0;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 1_000_000) {
    return 0;
  }
  return parsed;
}

export function parseTransactionFilters(raw: {
  type?: string | null;
  status?: string | null;
  search?: string | null;
  from?: string | null;
  to?: string | null;
  offset?: string | null;
}): TransactionFilters {
  const type = TRANSACTION_TYPE_FILTERS.some((filter) => filter.key === raw.type)
    ? (raw.type as TransactionTypeFilter)
    : "all";
  const status = TRANSACTION_STATUS_FILTERS.some(
    (filter) => filter.key === raw.status,
  )
    ? (raw.status as TransactionStatusFilter)
    : "all";

  const trimmedSearch = (raw.search ?? "").trim();
  const search = trimmedSearch.slice(0, 100);

  const rawFrom = (raw.from ?? "").trim();
  const rawTo = (raw.to ?? "").trim();
  let from = isValidDateOnly(rawFrom) ? rawFrom : "";
  let to = isValidDateOnly(rawTo) ? rawTo : "";
  if (from && to && from > to) {
    from = "";
    to = "";
  }

  return {
    type,
    status,
    search,
    from,
    to,
    offset: parseOffset(raw.offset),
  };
}

export function transactionListHref(
  filters: TransactionFilters,
  options: {
    offset?: number;
    transactionId?: string;
    receipt?: boolean;
  } = {},
): string {
  const params = new URLSearchParams();
  if (filters.type !== "all") params.set("type", filters.type);
  if (filters.status !== "all") params.set("status", filters.status);
  const search = filters.search.trim();
  if (search) params.set("search", search);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  const offset = options.offset ?? filters.offset;
  if (offset > 0) params.set("offset", String(offset));
  if (options.transactionId) {
    params.set("transaction", options.transactionId);
    if (options.receipt) params.set("receipt", "1");
  }
  const query = params.toString();
  return query ? `/transactions?${query}` : "/transactions";
}

export function transactionReceiptHref(transactionId: string): string {
  return `/api/v1/transactions/${encodeURIComponent(transactionId)}/receipt`;
}

export function statementHref(
  from: string,
  to: string,
  format: StatementFormat,
): string {
  const params = new URLSearchParams({ from, to, format });
  return `/api/v1/statements?${params.toString()}`;
}

export function defaultStatementRange(
  filters: Pick<TransactionFilters, "from" | "to">,
  now: Date = new Date(),
): { from: string; to: string } {
  if (
    filters.from &&
    filters.to &&
    isValidDateOnly(filters.from) &&
    isValidDateOnly(filters.to) &&
    filters.from <= filters.to &&
    statementRangeDayCount(filters.from, filters.to) <=
      MAX_STATEMENT_RANGE_DAYS
  ) {
    return { from: filters.from, to: filters.to };
  }
  return { from: utcMonthStart(now), to: utcDateOnly(now) };
}
