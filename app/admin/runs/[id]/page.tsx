import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/admin/admin-shell";
import { AdminStatusBadge } from "@/components/admin/admin-status-badge";
import { SplitBreakdown } from "@/components/admin/split-breakdown";
import {
  ADMIN_RUN_STATUS_LABELS,
  ADMIN_SALARY_STATUS_LABELS,
  runStatusTone,
} from "@/lib/admin/display";
import { requireAdminPage } from "@/lib/admin/page-guard";
import { getAdminRunDetail } from "@/lib/admin/payins";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import { settingsCardClass } from "@/lib/ui/surfaces";

export const instant = false;

export const metadata: Metadata = {
  title: "Admin run detail",
};

export default async function AdminRunDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireAdminPage();
  const { id } = await params;
  const detail = await getAdminRunDetail(id);
  if (!detail) notFound();

  const firstName = session.user.firstName?.trim() || "there";

  return (
    <AdminShell activeHref="/admin/runs" user={{ firstName }}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Link
            href="/admin/runs"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            ← Back to admin runs
          </Link>
          <Link
            href={`/admin/users/${detail.userId}`}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            View user
          </Link>
        </div>

        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-muted-foreground">
              Admin salary pay-in
            </p>
            <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
              {formatMinorUnits(detail.amountMinor, detail.currency)}
            </h1>
            <p className="mt-1 text-muted-foreground">
              {detail.userName} · {detail.userEmail}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <AdminStatusBadge tone={runStatusTone(detail.status)}>
              {ADMIN_RUN_STATUS_LABELS[detail.status]}
            </AdminStatusBadge>
            {detail.isTest ? (
              <AdminStatusBadge tone="neutral">Test activity</AdminStatusBadge>
            ) : null}
          </div>
        </header>

        <section
          aria-labelledby="run-details-heading"
          className={settingsCardClass}
        >
          <h2
            id="run-details-heading"
            className="font-display text-xl font-semibold tracking-[-0.02em]"
          >
            Pay-in details
          </h2>
          <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">
                Submitted amount
              </dt>
              <dd className="mt-1 text-foreground">
                {detail.submittedAmountMinor === null
                  ? "—"
                  : formatMinorUnits(
                      detail.submittedAmountMinor,
                      detail.currency,
                    )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                Confirmed amount
              </dt>
              <dd className="mt-1 text-foreground">
                {detail.confirmedAmountMinor === null
                  ? "—"
                  : formatMinorUnits(
                      detail.confirmedAmountMinor,
                      detail.currency,
                    )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Status</dt>
              <dd className="mt-1 text-foreground">
                {ADMIN_RUN_STATUS_LABELS[detail.status]}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Admin</dt>
              <dd className="mt-1 text-foreground">{detail.adminName}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Created</dt>
              <dd className="mt-1 text-foreground">
                {formatTimestamp(detail.createdAt)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                Provider reference
              </dt>
              <dd className="mt-1 font-mono text-xs text-foreground">
                {detail.providerReference}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Provider tx id</dt>
              <dd className="mt-1 font-mono text-xs text-foreground">
                {detail.providerTransactionId ?? "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Salary payment</dt>
              <dd className="mt-1 text-foreground">
                {detail.salaryPayment ? (
                  <Link
                    href={`/admin/transactions/${detail.salaryPayment.id}`}
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {ADMIN_SALARY_STATUS_LABELS[detail.salaryPayment.status]} ·{" "}
                    {formatMinorUnits(
                      detail.salaryPayment.amountMinor,
                      detail.salaryPayment.currency,
                    )}
                  </Link>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Type</dt>
              <dd className="mt-1 text-foreground">{detail.type}</dd>
            </div>
          </dl>

          {detail.result ? (
            <div className="mt-5 rounded-xl border border-border bg-secondary/35 p-3 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Result snapshot</p>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono">
                {JSON.stringify(detail.result, null, 2)}
              </pre>
            </div>
          ) : null}
        </section>

        {detail.splitExecution ? (
          <SplitBreakdown execution={detail.splitExecution} />
        ) : (
          <section className={settingsCardClass}>
            <h2 className="font-display text-xl font-semibold tracking-[-0.02em]">
              Split execution
            </h2>
            <p className="mt-3 text-sm text-muted-foreground">
              {detail.status === "failed"
                ? "The pay-in failed before a split execution was created."
                : "No split execution was created. The user had no active split rules, so the full salary remains in their salary account."}
            </p>
          </section>
        )}
      </div>
    </AdminShell>
  );
}
