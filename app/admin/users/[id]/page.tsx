import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/admin/admin-shell";
import { AdminStatusBadge } from "@/components/admin/admin-status-badge";
import {
  ADMIN_KYC_STATUS_LABELS,
  ADMIN_SALARY_ACCOUNT_STATUS_LABELS,
  ADMIN_SALARY_STATUS_LABELS,
  formatRuleValue,
  kycTone,
} from "@/lib/admin/display";
import { requireAdminPage } from "@/lib/admin/page-guard";
import { getAdminUserDetail } from "@/lib/admin/users";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import { SPLIT_EXECUTION_STATUS_LABELS, SPLIT_EXECUTION_TRIGGER_LABELS } from "@/lib/splits/display";
import { settingsCardClass } from "@/lib/ui/surfaces";

export const instant = false;

export const metadata: Metadata = {
  title: "User detail",
};

export default async function AdminUserDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireAdminPage();
  const { id } = await params;
  const detail = await getAdminUserDetail(id);
  if (!detail) notFound();

  const firstName = session.user.firstName?.trim() || "there";

  return (
    <AdminShell activeHref={`/admin/users/${id}`} user={{ firstName }}>
      <div className="space-y-6">
        <div>
          <Link
            href="/admin/users"
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            ← Back to users
          </Link>
        </div>

        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-muted-foreground">User</p>
            <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
              {detail.user.name}
            </h1>
            <p className="mt-1 text-muted-foreground">{detail.user.email}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Registered {formatTimestamp(detail.user.createdAt)}
            </p>
          </div>
          {detail.eligibility.eligible ? (
            <Link
              href={`/admin/payin?userId=${detail.user.id}`}
              className="inline-flex h-10 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-brand-blue-400 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              Start a test pay-in
            </Link>
          ) : (
            <p className="max-w-sm rounded-xl border border-border bg-secondary/50 px-3.5 py-2.5 text-sm text-muted-foreground">
              Pay-in unavailable: {detail.eligibility.reason}
            </p>
          )}
        </header>

        <div className="grid gap-6 lg:grid-cols-2">
          <section
            aria-labelledby="profile-heading"
            className={settingsCardClass}
          >
            <h2
              id="profile-heading"
              className="font-display text-xl font-semibold tracking-[-0.02em]"
            >
              Profile &amp; verification
            </h2>
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">Verification</dt>
                <dd className="mt-1 flex items-center gap-2">
                  <AdminStatusBadge tone={kycTone(detail.profile.kycStatus)}>
                    {ADMIN_KYC_STATUS_LABELS[detail.profile.kycStatus]}
                  </AdminStatusBadge>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Email</dt>
                <dd className="mt-1 text-foreground">
                  {detail.user.emailVerified ? "Verified" : "Not verified"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Phone</dt>
                <dd className="mt-1 text-foreground">
                  {detail.profile.phone ?? "Not set"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Country</dt>
                <dd className="mt-1 text-foreground">
                  {detail.profile.countryName ?? "Not set"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  Expected salary day
                </dt>
                <dd className="mt-1 text-foreground">
                  {detail.profile.expectedSalaryDay
                    ? `Day ${detail.profile.expectedSalaryDay}`
                    : "Not set"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  Identity check
                </dt>
                <dd className="mt-1 text-foreground">
                  {detail.verification
                    ? `${detail.verification.idType.toUpperCase()} ending ${detail.verification.idLast4} · liveness ${detail.verification.livenessStatus.replaceAll("_", " ")}`
                    : "No verification submitted"}
                </dd>
              </div>
            </dl>
          </section>

          <section
            aria-labelledby="salary-account-heading"
            className={settingsCardClass}
          >
            <h2
              id="salary-account-heading"
              className="font-display text-xl font-semibold tracking-[-0.02em]"
            >
              Salary account
            </h2>
            {detail.salaryAccount ? (
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted-foreground">Status</dt>
                  <dd className="mt-1 text-foreground">
                    <AdminStatusBadge
                      tone={
                        detail.salaryAccount.status === "active"
                          ? "success"
                          : detail.salaryAccount.status === "failed"
                            ? "danger"
                            : "neutral"
                      }
                    >
                      {
                        ADMIN_SALARY_ACCOUNT_STATUS_LABELS[
                          detail.salaryAccount.status
                        ]
                      }
                    </AdminStatusBadge>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Bank</dt>
                  <dd className="mt-1 text-foreground">
                    {detail.salaryAccount.bankName ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    Account number
                  </dt>
                  <dd className="mt-1 text-foreground">
                    {detail.salaryAccount.accountNumberMasked ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    Account name
                  </dt>
                  <dd className="mt-1 text-foreground">
                    {detail.salaryAccount.accountName ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Currency</dt>
                  <dd className="mt-1 text-foreground">
                    {detail.salaryAccount.currency}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Provisioned</dt>
                  <dd className="mt-1 text-foreground">
                    {detail.salaryAccount.provisionedAt
                      ? formatTimestamp(detail.salaryAccount.provisionedAt)
                      : "Not provisioned"}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="mt-4 text-sm text-muted-foreground">
                No salary account has been provisioned for this user.
              </p>
            )}
          </section>
        </div>

        <section
          aria-labelledby="destinations-heading"
          className={settingsCardClass}
        >
          <h2
            id="destinations-heading"
            className="font-display text-xl font-semibold tracking-[-0.02em]"
          >
            Wallets, beneficiaries &amp; rules
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Includes removed destinations and rules so historical executions
            stay traceable.
          </p>
          {detail.destinations.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">
              No wallets or beneficiaries yet.
            </p>
          ) : (
            <ul className="mt-4 space-y-4">
              {detail.destinations.map((destination) => (
                <li
                  key={`${destination.type}:${destination.id}`}
                  className="rounded-xl border border-border p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-medium text-foreground">
                        {destination.name}{" "}
                        <span className="text-xs font-normal text-muted-foreground">
                          {destination.type === "wallet"
                            ? "Wallet"
                            : "Beneficiary"}
                        </span>
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {destination.type === "beneficiary"
                          ? `${destination.bankName ?? "Bank"} · ${destination.accountNumberMasked ?? "—"}`
                          : `Category: ${destination.category.replaceAll("_", " ")}`}
                        {destination.deletedAt
                          ? ` · Removed ${formatTimestamp(destination.deletedAt)}`
                          : ""}
                      </p>
                    </div>
                    {destination.rule ? (
                      <div className="text-right text-xs text-muted-foreground">
                        <p className="font-medium text-foreground">
                          {destination.rule.name}
                        </p>
                        <p>
                          Priority {destination.rule.priority} ·{" "}
                          {formatRuleValue(
                            destination.rule.method,
                            destination.rule.value,
                          )}{" "}
                          · {destination.rule.status}
                          {destination.rule.deletedAt ? " (removed)" : ""}
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        No split rule
                      </p>
                    )}
                  </div>
                  {destination.rule && destination.rule.outcomes.length > 0 ? (
                    <ul className="mt-3 space-y-1 border-t border-border/60 pt-3 text-xs text-muted-foreground">
                      {destination.rule.outcomes.map((outcome) => (
                        <li key={`${outcome.executionId}:${outcome.status}`}>
                          {formatTimestamp(outcome.triggeredAt)} ·{" "}
                          {formatMinorUnits(outcome.requestedMinor)} requested ·{" "}
                          {formatMinorUnits(outcome.allocatedMinor)} allocated ·{" "}
                          {outcome.status}
                          {outcome.skipReason
                            ? ` (${outcome.skipReason.replaceAll("_", " ")})`
                            : outcome.reason
                              ? ` (${outcome.reason})`
                              : ""}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="grid gap-6 xl:grid-cols-2">
          <section
            aria-labelledby="salary-transactions-heading"
            className={settingsCardClass}
          >
            <h2
              id="salary-transactions-heading"
              className="font-display text-xl font-semibold tracking-[-0.02em]"
            >
              Salary transactions
            </h2>
            {detail.salaryTransactions.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">
                No salary transactions yet.
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {detail.salaryTransactions.map((payment) => (
                  <li
                    key={payment.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3 text-sm last:border-b-0 last:pb-0"
                  >
                    <div>
                      <Link
                        href={`/admin/transactions/${payment.id}`}
                        className="font-medium text-foreground underline-offset-4 hover:underline"
                      >
                        {formatMinorUnits(payment.amountMinor, payment.currency)}
                      </Link>
                      <span className="block text-xs text-muted-foreground">
                        {payment.providerReference} ·{" "}
                        {formatTimestamp(payment.createdAt)}
                      </span>
                    </div>
                    <AdminStatusBadge
                      tone={
                        payment.status === "confirmed"
                          ? "success"
                          : payment.status === "failed" ||
                              payment.status === "reversed"
                            ? "danger"
                            : "warning"
                      }
                    >
                      {ADMIN_SALARY_STATUS_LABELS[payment.status]}
                    </AdminStatusBadge>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            aria-labelledby="executions-heading"
            className={settingsCardClass}
          >
            <h2
              id="executions-heading"
              className="font-display text-xl font-semibold tracking-[-0.02em]"
            >
              Split executions
            </h2>
            {detail.recentExecutions.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">
                No split executions yet.
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {detail.recentExecutions.map((execution) => (
                  <li
                    key={execution.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3 text-sm last:border-b-0 last:pb-0"
                  >
                    <div>
                      <p className="font-medium text-foreground">
                        {formatMinorUnits(
                          execution.sourceAmountMinor,
                          execution.currency,
                        )}{" "}
                        ·{" "}
                        {SPLIT_EXECUTION_TRIGGER_LABELS[execution.trigger]}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatTimestamp(execution.createdAt)} ·{" "}
                        {formatMinorUnits(
                          execution.remainderMinor,
                          execution.currency,
                        )}{" "}
                        remainder
                      </p>
                    </div>
                    <AdminStatusBadge
                      tone={
                        execution.status === "successful"
                          ? "success"
                          : execution.status === "failed"
                            ? "danger"
                            : "warning"
                      }
                    >
                      {SPLIT_EXECUTION_STATUS_LABELS[execution.status]}
                    </AdminStatusBadge>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section
          aria-labelledby="ledger-heading"
          className={settingsCardClass}
        >
          <h2
            id="ledger-heading"
            className="font-display text-xl font-semibold tracking-[-0.02em]"
          >
            Recent ledger activity
          </h2>
          {detail.recentTransactions.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">
              No ledger transactions yet.
            </p>
          ) : (
            <ul className="mt-4 space-y-2 text-sm">
              {detail.recentTransactions.map((transaction) => (
                <li
                  key={transaction.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2 last:border-b-0 last:pb-0"
                >
                  <div>
                    <p className="font-medium text-foreground">
                      {transaction.description ?? transaction.type}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {transaction.reference} ·{" "}
                      {formatTimestamp(transaction.createdAt)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-medium text-foreground">
                      {formatMinorUnits(
                        transaction.amountMinor,
                        transaction.currency,
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {transaction.status}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AdminShell>
  );
}
