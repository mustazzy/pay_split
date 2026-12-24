import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/admin/admin-shell";
import { AdminStatusBadge } from "@/components/admin/admin-status-badge";
import { SplitBreakdown } from "@/components/admin/split-breakdown";
import { ADMIN_SALARY_STATUS_LABELS } from "@/lib/admin/display";
import { requireAdminPage } from "@/lib/admin/page-guard";
import { getAdminSalaryTransactionDetail } from "@/lib/admin/transactions";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import { settingsCardClass } from "@/lib/ui/surfaces";

export const instant = false;

export const metadata: Metadata = {
  title: "Salary transaction detail",
};

export default async function AdminTransactionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireAdminPage();
  const { id } = await params;
  const detail = await getAdminSalaryTransactionDetail(id);
  if (!detail) notFound();

  const firstName = session.user.firstName?.trim() || "there";

  return (
    <AdminShell
      activeHref="/admin/transactions"
      user={{ firstName }}
    >
      <div className="space-y-6">
        <div>
          <Link
            href="/admin/transactions"
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            ← Back to salary transactions
          </Link>
        </div>

        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-muted-foreground">
              Salary transaction
            </p>
            <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
              {formatMinorUnits(detail.amountMinor, detail.currency)}
            </h1>
            <p className="mt-1 text-muted-foreground">
              {detail.userName} · {detail.userEmail}
            </p>
          </div>
          <AdminStatusBadge
            tone={
              detail.status === "confirmed"
                ? "success"
                : detail.status === "failed" || detail.status === "reversed"
                  ? "danger"
                  : "warning"
            }
          >
            {ADMIN_SALARY_STATUS_LABELS[detail.status]}
          </AdminStatusBadge>
        </header>

        <section
          aria-labelledby="transaction-details-heading"
          className={settingsCardClass}
        >
          <h2
            id="transaction-details-heading"
            className="font-display text-xl font-semibold tracking-[-0.02em]"
          >
            Payment details
          </h2>
          <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">User</dt>
              <dd className="mt-1">
                <Link
                  href={`/admin/users/${detail.userId}`}
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  {detail.userName}
                </Link>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Amount</dt>
              <dd className="mt-1 text-foreground">
                {formatMinorUnits(detail.amountMinor, detail.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Provider fee</dt>
              <dd className="mt-1 text-foreground">
                {formatMinorUnits(detail.feeMinor, detail.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Provider</dt>
              <dd className="mt-1 text-foreground">{detail.provider}</dd>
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
              <dt className="text-xs text-muted-foreground">
                Provider transaction id
              </dt>
              <dd className="mt-1 font-mono text-xs text-foreground">
                {detail.providerTransactionId}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Salary account</dt>
              <dd className="mt-1 text-foreground">
                {detail.salaryAccountMasked ?? "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Paid at</dt>
              <dd className="mt-1 text-foreground">
                {detail.paidAt ? formatTimestamp(detail.paidAt) : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Confirmed at</dt>
              <dd className="mt-1 text-foreground">
                {detail.confirmedAt ? formatTimestamp(detail.confirmedAt) : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Sender</dt>
              <dd className="mt-1 text-foreground">
                {detail.sender
                  ? [
                      detail.sender.accountName,
                      detail.sender.accountNumberMasked,
                      detail.sender.bankCode
                        ? `bank ${detail.sender.bankCode}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "—"
                  : "—"}
              </dd>
            </div>
          </dl>

          {detail.adminRunIds.length > 0 ? (
            <p className="mt-5 text-sm text-muted-foreground">
              Admin pay-in run:{" "}
              {detail.adminRunIds.map((runId, index) => (
                <span key={runId}>
                  {index > 0 ? ", " : ""}
                  <Link
                    href={`/admin/runs/${runId}`}
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {runId}
                  </Link>
                </span>
              ))}
            </p>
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
              No split execution was created for this salary payment. This
              usually means the user had no active split rules when the salary
              was confirmed.
            </p>
          </section>
        )}
      </div>
    </AdminShell>
  );
}
