import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { SplitHistoryList } from "@/components/split-history/split-history-list";
import { SplitHistoryLoading } from "@/components/split-history/split-history-loading";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";
import { listSplitExecutions } from "@/lib/splits/history";
import type {
  SplitHistoryStatusFilter,
  SplitHistoryTriggerFilter,
} from "@/components/split-history/split-history-list";
import {
  SPLIT_HISTORY_PAGE_SIZE,
  SPLIT_HISTORY_STATUS_FILTERS,
  SPLIT_HISTORY_TRIGGER_FILTERS,
} from "@/components/split-history/split-history-list";

export const instant = false;

export const metadata: Metadata = {
  title: "Split history",
};

type SearchParamValue = string | string[] | undefined;
export type SplitHistorySearchParams = Record<string, SearchParamValue>;

function firstParam(value: SearchParamValue): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function parseStatus(value: string | null): SplitHistoryStatusFilter {
  return SPLIT_HISTORY_STATUS_FILTERS.some((filter) => filter.key === value)
    ? (value as SplitHistoryStatusFilter)
    : "all";
}

function parseTrigger(value: string | null): SplitHistoryTriggerFilter {
  return SPLIT_HISTORY_TRIGGER_FILTERS.some((filter) => filter.key === value)
    ? (value as SplitHistoryTriggerFilter)
    : "all";
}

function parseOffset(value: string | null): number {
  if (!value || !/^\d+$/.test(value)) return 0;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 1_000_000) {
    return 0;
  }
  return parsed;
}

export async function SplitHistoryContent({
  searchParams,
}: {
  searchParams?: Promise<SplitHistorySearchParams>;
} = {}) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in?next=%2Fsplit%2Fhistory");

  const resolvedParams = searchParams ? await searchParams : {};
  const status = parseStatus(firstParam(resolvedParams.status));
  const trigger = parseTrigger(firstParam(resolvedParams.trigger));
  const offset = parseOffset(firstParam(resolvedParams.offset));

  const history = await listSplitExecutions(session.user.id, {
    limit: SPLIT_HISTORY_PAGE_SIZE,
    offset,
    status,
    trigger,
  });

  return (
    <AppShell activeHref="/split/history" user={getAppShellUser(session)}>
      <SplitHistoryList
        history={history}
        status={status}
        trigger={trigger}
      />
    </AppShell>
  );
}

export default function SplitHistoryPage({
  searchParams,
}: {
  searchParams: Promise<SplitHistorySearchParams>;
}) {
  return (
    <Suspense fallback={<SplitHistoryLoading variant="list" />}>
      <SplitHistoryContent searchParams={searchParams} />
    </Suspense>
  );
}
