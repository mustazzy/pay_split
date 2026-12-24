import type { Metadata } from "next";
import Link from "next/link";
import { AdminShell } from "@/components/admin/admin-shell";
import { AdminStatusBadge } from "@/components/admin/admin-status-badge";
import {
  ADMIN_KYC_STATUS_LABELS,
  ADMIN_SALARY_ACCOUNT_STATUS_LABELS,
  kycTone,
} from "@/lib/admin/display";
import { requireAdminPage } from "@/lib/admin/page-guard";
import { listAdminUsers } from "@/lib/admin/users";
import { inputClass } from "@/components/auth/form-controls";
import { settingsCardClass } from "@/lib/ui/surfaces";
import { cn } from "@/lib/utils";

export const instant = false;

export const metadata: Metadata = {
  title: "Users",
};

const PAGE_SIZE = 25;

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function buildQuery(
  params: { q?: string; eligibility?: string; page?: number },
): string {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.eligibility && params.eligibility !== "all") {
    search.set("eligibility", params.eligibility);
  }
  if (params.page && params.page > 1) search.set("page", String(params.page));
  const query = search.toString();
  return query ? `?${query}` : "";
}

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireAdminPage();
  const params = await searchParams;
  const q = single(params.q)?.trim() ?? "";
  const eligibilityParam = single(params.eligibility);
  const eligibility =
    eligibilityParam === "eligible" || eligibilityParam === "ineligible"
      ? eligibilityParam
      : "all";
  const pageParam = Number.parseInt(single(params.page) ?? "1", 10);
  const page = Number.isFinite(pageParam) && pageParam > 1 ? pageParam : 1;

  const result = await listAdminUsers({
    q: q || undefined,
    eligibility,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  const firstName = session.user.firstName?.trim() || "there";
  const hasPrev = page > 1;
  const hasNext = result.pagination.hasMore;

  return (
    <AdminShell activeHref="/admin/users" user={{ firstName }}>
      <div className="space-y-6">
        <header>
          <p className="text-sm font-medium text-muted-foreground">Admin</p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
            Users
          </h1>
          <p className="mt-3 max-w-2xl text-muted-foreground">
            Search registered customers, check their verification status and see
            who is eligible for an admin salary pay-in.
          </p>
        </header>

        <form
          method="get"
          action="/admin/users"
          className={cn(settingsCardClass, "grid gap-4 sm:grid-cols-[1fr_14rem_auto] sm:items-end")}
        >
          <div className="space-y-2">
            <label
              htmlFor="q"
              className="text-[0.8125rem] font-medium text-foreground"
            >
              Search users
            </label>
            <input
              id="q"
              name="q"
              type="search"
              defaultValue={q}
              placeholder="Name or email"
              className={inputClass}
            />
          </div>
          <div className="space-y-2">
            <label
              htmlFor="eligibility"
              className="text-[0.8125rem] font-medium text-foreground"
            >
              Pay-in eligibility
            </label>
            <select
              id="eligibility"
              name="eligibility"
              defaultValue={eligibility}
              className={inputClass}
            >
              <option value="all">All users</option>
              <option value="eligible">Eligible for pay-in</option>
              <option value="ineligible">Not eligible</option>
            </select>
          </div>
          <button
            type="submit"
            className="h-12 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-brand-blue-400 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Search
          </button>
        </form>

        {q || eligibility !== "all" ? (
          <p className="text-sm text-muted-foreground">
            {result.pagination.total.toLocaleString("en-NG")} matching user
            {result.pagination.total === 1 ? "" : "s"}.{" "}
            <Link
              href="/admin/users"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              Clear filters
            </Link>
          </p>
        ) : null}

        <section
          aria-labelledby="users-table-heading"
          className={settingsCardClass}
        >
          <h2 id="users-table-heading" className="sr-only">
            Registered users
          </h2>

          {result.users.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No users match these filters.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[56rem] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 font-medium">User</th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Verification
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Salary account
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Pay-in eligibility
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {result.users.map((user) => (
                    <tr
                      key={user.id}
                      className="border-b border-border/60 align-top last:border-b-0"
                    >
                      <td className="py-3 pr-3">
                        <Link
                          href={`/admin/users/${user.id}`}
                          className="font-medium text-foreground underline-offset-4 hover:underline"
                        >
                          {user.name}
                        </Link>
                        <span className="block text-xs text-muted-foreground">
                          {user.email}
                        </span>
                      </td>
                      <td className="py-3 pr-3">
                        <AdminStatusBadge tone={kycTone(user.kycStatus)}>
                          {ADMIN_KYC_STATUS_LABELS[user.kycStatus]}
                        </AdminStatusBadge>
                      </td>
                      <td className="py-3 pr-3 text-xs text-muted-foreground">
                        {user.salaryAccountStatus ? (
                          <>
                            <span className="block text-foreground">
                              {
                                ADMIN_SALARY_ACCOUNT_STATUS_LABELS[
                                  user.salaryAccountStatus
                                ]
                              }
                            </span>
                            {user.salaryAccountNumberMasked ? (
                              <span className="block">
                                {user.salaryAccountNumberMasked}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          "Not provisioned"
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        <AdminStatusBadge tone={user.eligibility.eligible ? "success" : "neutral"}>
                          {user.eligibility.eligible
                            ? "Eligible"
                            : "Not eligible"}
                        </AdminStatusBadge>
                        {!user.eligibility.eligible && user.eligibility.reason ? (
                          <span className="mt-1 block max-w-xs text-xs text-muted-foreground">
                            {user.eligibility.reason}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-3 text-right">
                        <Link
                          href={`/admin/users/${user.id}`}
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
          aria-label="Users pagination"
          className="flex items-center justify-between gap-4 text-sm"
        >
          <div>
            {hasPrev ? (
              <Link
                href={`/admin/users${buildQuery({
                  q,
                  eligibility,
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
            users
          </p>
          <div>
            {hasNext ? (
              <Link
                href={`/admin/users${buildQuery({
                  q,
                  eligibility,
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
