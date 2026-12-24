import type { Metadata } from "next";
import Link from "next/link";
import { AdminShell } from "@/components/admin/admin-shell";
import { AdminStatusBadge } from "@/components/admin/admin-status-badge";
import { ButtonLink } from "@/components/ui/button-link";
import {
  ADMIN_RUN_STATUS_LABELS,
  runStatusTone,
} from "@/lib/admin/display";
import { listAdminRuns } from "@/lib/admin/payins";
import { requireAdminPage } from "@/lib/admin/page-guard";
import { getAdminOverview } from "@/lib/admin/users";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import { settingsCardClass } from "@/lib/ui/surfaces";

export const instant = false;

export const metadata: Metadata = {
  title: "Admin console",
};

function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-[1.25rem] border border-border bg-card p-5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-2 font-display text-2xl font-semibold tracking-[-0.02em] text-foreground">
        {value}
      </dd>
      {hint ? (
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export default async function AdminHomePage() {
  const session = await requireAdminPage();
  const firstName = session.user.firstName?.trim() || "there";
  const [overview, recentRuns] = await Promise.all([
    getAdminOverview(),
    listAdminRuns({ limit: 5 }),
  ]);
  const { totals } = overview;

  return (
    <AdminShell activeHref="/admin" user={{ firstName }}>
      <div className="space-y-8">
        <header>
          <p className="text-sm font-medium text-muted-foreground">
            Admin console
          </p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
            Welcome back, {firstName}
          </h1>
          <p className="mt-3 max-w-2xl text-muted-foreground">
            Monitor PaySplit users, salary transactions and admin-initiated test
            pay-ins from one place.
          </p>
        </header>

        <section aria-labelledby="overview-totals-heading">
          <h2 id="overview-totals-heading" className="sr-only">
            Platform totals
          </h2>
          <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Registered users"
              value={totals.registeredUsers.toLocaleString("en-NG")}
            />
            <StatCard
              label="Verified users"
              value={totals.verifiedUsers.toLocaleString("en-NG")}
            />
            <StatCard
              label="Unverified users"
              value={totals.unverifiedUsers.toLocaleString("en-NG")}
            />
            <StatCard
              label="Confirmed salary paid"
              value={formatMinorUnits(
                totals.confirmedSalaryTotalMinor,
                overview.currency,
              )}
              hint={`${totals.confirmedSalaryCount.toLocaleString("en-NG")} confirmed salary payment${totals.confirmedSalaryCount === 1 ? "" : "s"}`}
            />
          </dl>
        </section>

        <section
          aria-labelledby="quick-actions-heading"
          className={settingsCardClass}
        >
          <h2
            id="quick-actions-heading"
            className="font-display text-xl font-semibold tracking-[-0.02em]"
          >
            Quick actions
          </h2>
          <div className="mt-4 flex flex-wrap gap-3">
            <ButtonLink href="/admin/users">View users</ButtonLink>
            <ButtonLink href="/admin/transactions" variant="outline">
              Salary transactions
            </ButtonLink>
            <ButtonLink href="/admin/payin" variant="outline">
              Start a test pay-in
            </ButtonLink>
            <ButtonLink href="/admin/runs" variant="outline">
              Admin runs
            </ButtonLink>
          </div>
        </section>

        <section
          aria-labelledby="recent-runs-heading"
          className={settingsCardClass}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2
              id="recent-runs-heading"
              className="font-display text-xl font-semibold tracking-[-0.02em]"
            >
              Recent admin runs
            </h2>
            <Link
              href="/admin/runs"
              className="text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              View all runs
            </Link>
          </div>

          {recentRuns.runs.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">
              No admin pay-in runs yet.{" "}
              <Link
                href="/admin/payin"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Start a test pay-in
              </Link>
              .
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 font-medium">User</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Amount</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Status</th>
                    <th scope="col" className="py-2 font-medium">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {recentRuns.runs.map((run) => (
                    <tr
                      key={run.id}
                      className="border-b border-border/60 last:border-b-0"
                    >
                      <td className="py-2.5 pr-3">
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
                      <td className="py-2.5 pr-3 text-foreground">
                        {formatMinorUnits(run.amountMinor, run.currency)}
                      </td>
                      <td className="py-2.5 pr-3">
                        <AdminStatusBadge tone={runStatusTone(run.status)}>
                          {ADMIN_RUN_STATUS_LABELS[run.status]}
                        </AdminStatusBadge>
                      </td>
                      <td className="py-2.5 text-xs text-muted-foreground">
                        {formatTimestamp(run.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AdminShell>
  );
}

