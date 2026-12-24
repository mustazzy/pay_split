import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { TransactionDetailPanel } from "@/components/transactions/transaction-detail";
import { TransactionsList } from "@/components/transactions/transactions-list";
import { TransactionsLoading } from "@/components/transactions/transactions-loading";
import { TransactionsNotFound } from "@/components/transactions/transactions-not-found";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";
import { TransactionError } from "@/lib/transactions/errors";
import {
  TRANSACTIONS_PAGE_SIZE,
  defaultStatementRange,
  parseTransactionFilters,
  transactionListHref,
} from "@/lib/transactions/filters";
import {
  getTransactionDetail,
  listTransactions,
} from "@/lib/transactions/service";
import type { TransactionDetailView } from "@/lib/transactions/view-types";

export const instant = false;

export const metadata: Metadata = {
  title: "Transactions",
};

type SearchParamValue = string | string[] | undefined;
export type TransactionsSearchParams = Record<string, SearchParamValue>;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function firstParam(value: SearchParamValue): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function readRawParams(params: TransactionsSearchParams) {
  return {
    type: firstParam(params.type),
    status: firstParam(params.status),
    search: firstParam(params.search),
    from: firstParam(params.from),
    to: firstParam(params.to),
    offset: firstParam(params.offset),
    transaction: firstParam(params.transaction),
    receipt: firstParam(params.receipt),
  };
}

export async function TransactionsContent({
  searchParams,
}: {
  searchParams?: Promise<TransactionsSearchParams>;
} = {}) {
  const resolvedParams = searchParams ? await searchParams : {};
  const raw = readRawParams(resolvedParams);
  const nextParams = new URLSearchParams();
  for (const key of [
    "type",
    "status",
    "search",
    "from",
    "to",
    "offset",
    "transaction",
    "receipt",
  ] as const) {
    const value = raw[key];
    if (value && value.trim() !== "") nextParams.set(key, value);
  }
  const nextPath = nextParams.toString()
    ? `/transactions?${nextParams.toString()}`
    : "/transactions";

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect(`/sign-in?next=${encodeURIComponent(nextPath)}`);
  }

  const filters = parseTransactionFilters(raw);
  const transactionId = raw.transaction?.trim() || null;
  const receiptRequested = raw.receipt === "1";
  const user = getAppShellUser(session);

  if (transactionId) {
    if (!UUID_RE.test(transactionId)) {
      return (
        <AppShell activeHref="/transactions" user={user}>
          <TransactionsNotFound backHref={transactionListHref(filters)} />
        </AppShell>
      );
    }

    let transaction: TransactionDetailView;
    try {
      transaction = await getTransactionDetail(
        session.user.id,
        transactionId,
      );
    } catch (error) {
      if (
        error instanceof TransactionError &&
        (error.status === 404 || error.status === 400)
      ) {
        return (
          <AppShell activeHref="/transactions" user={user}>
            <TransactionsNotFound backHref={transactionListHref(filters)} />
          </AppShell>
        );
      }
      throw error;
    }

    return (
      <AppShell activeHref="/transactions" user={user}>
        <TransactionDetailPanel
          transaction={transaction}
          backHref={transactionListHref(filters)}
          autoReceiptDownload={receiptRequested}
        />
      </AppShell>
    );
  }

  const list = await listTransactions(session.user.id, {
    limit: TRANSACTIONS_PAGE_SIZE,
    offset: filters.offset,
    type: filters.type,
    status: filters.status,
    search: filters.search || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
  });
  const statementDefaults = defaultStatementRange(filters);

  return (
    <AppShell activeHref="/transactions" user={user}>
      <TransactionsList
        list={list}
        filters={filters}
        statementDefaults={statementDefaults}
      />
    </AppShell>
  );
}

export default function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<TransactionsSearchParams>;
}) {
  return (
    <Suspense fallback={<TransactionsLoading variant="list" />}>
      <TransactionsContent searchParams={searchParams} />
    </Suspense>
  );
}
