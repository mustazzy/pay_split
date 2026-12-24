import type { Metadata } from "next";
import Link from "next/link";
import { AdminShell } from "@/components/admin/admin-shell";
import { AdminStatusBadge } from "@/components/admin/admin-status-badge";
import { inputClass } from "@/components/auth/form-controls";
import { ADMIN_SALARY_STATUS_LABELS } from "@/lib/admin/display";
import { requireAdminPage } from "@/lib/admin/page-guard";
import { listAdminSalaryTransactions } from "@/lib/admin/transactions";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import { settingsCardClass } from "@/lib/ui/surfaces";
import { cn } from "@/lib/utils";

export const instant = false;

export const metadata: Metadata = {
  title: "Salary transactions",
};

const PAGE_SIZE = 25;
const STATUSES = ["pending", "confirmed", "failed", "reversed"] as const;

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function buildQuery(params: {
  q?: string;
  status?: string;
  from?: string;
  to?: string;
  page?: number;
}): string {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.status && params.status !== "all") {
    search.set("status", params.status);
  }
  if (params.from) search.set("from", params.from);
  if (params.to) search.set("to", params.to);
  if (params.page && params.page > 1) search.set("page", String(params.page));
  const query = search.toString();
  return query ? `?${query}` : "";
}

export default async function AdminTransactionsPage({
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
  const from = single(params.from) ?? "";
  const to = single(params.to) ?? "";
  const pageParam = Number.parseInt(single(params.page) ?? "1", 10);
  const page = Number.isFinite(pageParam) && pageParam > 1 ? pageParam : 1;

  const result = await listAdminSalaryTransactions({
    q: q || undefined,
    status,
    from: from || undefined,
    to: to || undefined,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  const firstName = session.user.firstName?.trim() || "there";
  const hasFilters = Boolean(q || status !== "all" || from || to);

  return (
    <AdminShell activeHref="/admin/transactions" user={{ firstName }}>
      <div className="space-y-6">
        <header>
          <p className="text-sm font-medium text-muted-foreground">Admin</p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
            Salary transactions
          </h1>
          <p className="mt-3 max-w-2xl text-muted-foreground">
            Every salary payment across the platform, with the provider
            reference and the split result for each payment.
          </p>
        </header>

        <form
          method="get"
          action="/admin/transactions"
          className={cn(
            settingsCardClass,
            "grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_11rem_9.5rem_9.5rem_auto] lg:items-end",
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
              placeholder="User or provider reference"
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
              <option value="confirmed">Confirmed</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed</option>
              <option value="reversed">Reversed</option>
            </select>
          </div>
          <div className="space-y-2">
            <label
              htmlFor="from"
              className="text-[0.8125rem] font-medium text-foreground"
            >
              From
            </label>
            <input
              id="from"
              name="from"
              type="date"
              defaultValue={from}
              className={inputClass}
            />
          </div>
          <div className="space-y-2">
            <label
              htmlFor="to"
              className="text-[0.8125rem] font-medium text-foreground"
            >
              To
            </label>
            <input
              id="to"
              name="to"
              type="date"
              defaultValue={to}
              className={inputClass}
            />
          </div>
          <button
            type="submit"
            className="h-12 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-brand-blue-400 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Filter
          </button>
        </form>

        {hasFilters ? (
          <p className="text-sm text-muted-foreground">
            {result.pagination.total.toLocaleString("en-NG")} matching
            transaction
            {result.pagination.total === 1 ? "" : "s"}.{" "}
            <Link
              href="/admin/transactions"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              Clear filters
            </Link>
          </p>
        ) : null}

        <section
          aria-labelledby="salary-transactions-heading"
          className={settingsCardClass}
        >
          <h2 id="salary-transactions-heading" className="sr-only">
            Platform salary transactions
          </h2>
          {result.transactions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No salary transactions match these filters.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[48rem] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 font-medium">Date</th>
                    <th scope="col" className="py-2 pr-3 font-medium">User</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Amount</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Status</th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Provider reference
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {result.transactions.map((transaction) => (
                    <tr
                      key={transaction.id}
                      className="border-b border-border/60 align-top last:border-b-0"
                    >
                      <td className="py-3 pr-3 text-xs text-muted-foreground">
                        {formatTimestamp(transaction.createdAt)}
                      </td>
                      <td className="py-3 pr-3">
                        <Link
                          href={`/admin/users/${transaction.userId}`}
                          className="font-medium text-foreground underline-offset-4 hover:underline"
                        >
                          {transaction.userName}
                        </Link>
                        <span className="block text-xs text-muted-foreground">
                          {transaction.userEmail}
                        </span>
                      </td>
                      <td className="py-3 pr-3 text-foreground">
                        {formatMinorUnits(
                          transaction.amountMinor,
                          transaction.currency,
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        <AdminStatusBadge
                          tone={
                            transaction.status === "confirmed"
                              ? "success"
                              : transaction.status === "failed" ||
                                  transaction.status === "reversed"
                                ? "danger"
                                : "warning"
                          }
                        >
                          {ADMIN_SALARY_STATUS_LABELS[transaction.status]}
                        </AdminStatusBadge>
                      </td>
                      <td className="py-3 pr-3 font-mono text-xs text-muted-foreground">
                        {transaction.providerReference}
                      </td>
                      <td className="py-3 text-right">
                        <Link
                          href={`/admin/transactions/${transaction.id}`}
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
          aria-label="Salary transactions pagination"
          className="flex items-center justify-between gap-4 text-sm"
        >
          <div>
            {page > 1 ? (
              <Link
                href={`/admin/transactions${buildQuery({
                  q,
                  status,
                  from,
                  to,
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
            Page {page} ·{" "}
            {result.pagination.total.toLocaleString("en-NG")} transactions
          </p>
          <div>
            {result.pagination.hasMore ? (
              <Link
                href={`/admin/transactions${buildQuery({
                  q,
                  status,
                  from,
                  to,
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
