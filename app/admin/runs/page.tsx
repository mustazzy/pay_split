import type { Metadata } from "next";
import Link from "next/link";
import { AdminShell } from "@/components/admin/admin-shell";
import { AdminStatusBadge } from "@/components/admin/admin-status-badge";
import { inputClass } from "@/components/auth/form-controls";
import {
  ADMIN_RUN_STATUS_LABELS,
  runStatusTone,
} from "@/lib/admin/display";
import { requireAdminPage } from "@/lib/admin/page-guard";
import { listAdminRuns } from "@/lib/admin/payins";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import { settingsCardClass } from "@/lib/ui/surfaces";
import { cn } from "@/lib/utils";

export const instant = false;

export const metadata: Metadata = {
  title: "Admin runs",
};

const PAGE_SIZE = 25;
const STATUSES = [
  "pending",
  "confirmed",
  "split_pending",
  "completed",
  "failed",
] as const;

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function buildQuery(params: {
  q?: string;
  status?: string;
  page?: number;
}): string {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.status && params.status !== "all") {
    search.set("status", params.status);
  }
  if (params.page && params.page > 1) search.set("page", String(params.page));
  const query = search.toString();
  return query ? `?${query}` : "";
}

export default async function AdminRunsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireAdminPage();
  const params = await searchParams;
  const q = single(params.q)?.trim() ?? "";
  const statusParam = single(params.status);
  const status =
    statusParam && (STATUSES as readonly string[]).includes(statusParam)
      ? (statusParam as (typeof STATUSES)[number])
      : "all";
  const pageParam = Number.parseInt(single(params.page) ?? "1", 10);
  const page = Number.isFinite(pageParam) && pageParam > 1 ? pageParam : 1;

  const result = await listAdminRuns({
    q: q || undefined,
    status,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  const firstName = session.user.firstName?.trim() || "there";

  return (
    <AdminShell activeHref="/admin/runs" user={{ firstName }}>
      <div className="space-y-6">
        <header>
          <p className="text-sm font-medium text-muted-foreground">Admin</p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
            Admin runs
          </h1>
          <p className="mt-3 max-w-2xl text-muted-foreground">
            Every admin-initiated salary pay-in with its user, amount, status
            and split result.
          </p>
        </header>

        <form
          method="get"
          action="/admin/runs"
          className={cn(
            settingsCardClass,
            "grid gap-4 sm:grid-cols-[1fr_14rem_auto] sm:items-end",
          )}
        >
          <div className="space-y-2">
            <label
              htmlFor="q"
              className="text-[0.8125rem] font-medium text-foreground"
            >
              Search
            </label>
            <input
              id="q"
              name="q"
              type="search"
              defaultValue={q}
              placeholder="User, admin or provider reference"
              className={inputClass}
            />
          </div>
          <div className="space-y-2">
            <label
              htmlFor="status"
              className="text-[0.8125rem] font-medium text-foreground"
            >
              Status
            </label>
            <select
              id="status"
              name="status"
              defaultValue={status}
              className={inputClass}
            >
              <option value="all">All statuses</option>
              <option value="completed">Completed</option>
              <option value="split_pending">Split pending</option>
              <option value="confirmed">Confirmed</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed</option>
            </select>
          </div>
          <button
            type="submit"
            className="h-12 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-brand-blue-400 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Filter
          </button>
        </form>

        <section
          aria-labelledby="admin-runs-heading"
          className={settingsCardClass}
        >
          <h2 id="admin-runs-heading" className="sr-only">
            Admin pay-in runs
          </h2>
          {result.runs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No admin runs match these filters.{" "}
              <Link
                href="/admin/payin"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Start a test pay-in
              </Link>
              .
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[52rem] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Created
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">User</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Admin</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Amount</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Status</th>
                    <th scope="col" className="py-2 font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {result.runs.map((run) => (
                    <tr
                      key={run.id}
                      className="border-b border-border/60 align-top last:border-b-0"
                    >
                      <td className="py-3 pr-3 text-xs text-muted-foreground">
                        {formatTimestamp(run.createdAt)}
                      </td>
                      <td className="py-3 pr-3">
                        <Link
                          href={`/admin/runs/${run.id}`}
                          className="font-medium text-foreground underline-offset-4 hover:underline"
                        >
                          {run.userName}
                        </Link>
                        <span className="block text-xs text-muted-foreground">
                          {run.userEmail}
                        </span>
                      </td>
                      <td className="py-3 pr-3 text-foreground">
                        {run.adminName}
                      </td>
                      <td className="py-3 pr-3 text-foreground">
                        {formatMinorUnits(run.amountMinor, run.currency)}
                      </td>
                      <td className="py-3 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <AdminStatusBadge tone={runStatusTone(run.status)}>
                            {ADMIN_RUN_STATUS_LABELS[run.status]}
                          </AdminStatusBadge>
                          {run.isTest ? (
                            <AdminStatusBadge tone="neutral">
                              Test
                            </AdminStatusBadge>
                          ) : null}
                        </div>
                      </td>
                      <td className="py-3 text-right">
                        <Link
                          href={`/admin/runs/${run.id}`}
                          className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                        >
                          View
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <nav
          aria-label="Admin runs pagination"
          className="flex items-center justify-between gap-4 text-sm"
        >
          <div>
            {page > 1 ? (
              <Link
                href={`/admin/runs${buildQuery({
                  q,
                  status,
                  page: page - 1,
                })}`}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Previous
              </Link>
            ) : (
              <span className="text-muted-foreground">Previous</span>
            )}
          </div>
          <p className="text-muted-foreground">
            Page {page} · {result.pagination.total.toLocaleString("en-NG")}{" "}
            runs
          </p>
          <div>
            {result.pagination.hasMore ? (
              <Link
                href={`/admin/runs${buildQuery({
                  q,
                  status,
                  page: page + 1,
                })}`}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Next
              </Link>
            ) : (
              <span className="text-muted-foreground">Next</span>
            )}
          </div>
        </nav>
      </div>
    </AdminShell>
  );
}
