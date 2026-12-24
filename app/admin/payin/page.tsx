import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminPayInForm } from "@/components/admin/admin-payin-form";
import { AdminShell } from "@/components/admin/admin-shell";
import { AdminStatusBadge } from "@/components/admin/admin-status-badge";
import { inputClass } from "@/components/auth/form-controls";
import {
  ADMIN_KYC_STATUS_LABELS,
  ADMIN_SALARY_ACCOUNT_STATUS_LABELS,
  formatRuleValue,
  kycTone,
} from "@/lib/admin/display";
import { requireAdminPage } from "@/lib/admin/page-guard";
import { getAdminPayInPreview } from "@/lib/admin/payins";
import { listAdminUsers } from "@/lib/admin/users";
import { formatMinorUnits, parseMajorUnitsToMinor } from "@/lib/format/money";
import { settingsCardClass } from "@/lib/ui/surfaces";
import { cn } from "@/lib/utils";

export const instant = false;

export const metadata: Metadata = {
  title: "Salary pay-in",
};

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function AdminPayInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireAdminPage();
  const params = await searchParams;
  const firstName = session.user.firstName?.trim() || "there";

  const rawUserId = single(params.userId)?.trim();
  const rawAmount = single(params.amount)?.trim() ?? "";

  if (!rawUserId) {
    const q = single(params.q)?.trim() ?? "";
    const result = await listAdminUsers({
      q: q || undefined,
      limit: 20,
    });

    return (
      <AdminShell activeHref="/admin/payin" user={{ firstName }}>
        <div className="space-y-6">
          <header>
            <p className="text-sm font-medium text-muted-foreground">Admin</p>
            <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
              Test salary pay-in
            </h1>
            <p className="mt-3 max-w-2xl text-muted-foreground">
              Choose a verified user with an active salary account to review
              their rules and record a test salary pay-in.
            </p>
          </header>

          <div
            role="note"
            className="rounded-[1.25rem] border border-warning/25 bg-warning-muted px-4 py-3 text-sm text-warning"
          >
            HePaid test mode has no sandbox endpoint that credits a virtual
            account, so this flow records a clearly marked test salary credit
            and runs the same salary and split pipeline. It is not represented
            as a live customer salary receipt.
          </div>

          <form
            method="get"
            action="/admin/payin"
            className={cn(
              settingsCardClass,
              "grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end",
            )}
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
            <button
              type="submit"
              className="h-12 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-brand-blue-400 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              Search
            </button>
          </form>

          <section
            aria-labelledby="eligible-users-heading"
            className={settingsCardClass}
          >
            <h2
              id="eligible-users-heading"
              className="font-display text-xl font-semibold tracking-[-0.02em]"
            >
              Choose a user
            </h2>
            {result.users.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">
                No users match this search.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[42rem] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs text-muted-foreground">
                      <th scope="col" className="py-2 pr-3 font-medium">User</th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        Verification
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        Eligibility
                      </th>
                      <th scope="col" className="py-2 font-medium">
                        <span className="sr-only">Select</span>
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
                          <p className="font-medium text-foreground">
                            {user.name}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {user.email}
                          </p>
                        </td>
                        <td className="py-3 pr-3">
                          <AdminStatusBadge tone={kycTone(user.kycStatus)}>
                            {ADMIN_KYC_STATUS_LABELS[user.kycStatus]}
                          </AdminStatusBadge>
                        </td>
                        <td className="py-3 pr-3">
                          {user.eligibility.eligible ? (
                            <AdminStatusBadge tone="success">
                              Eligible
                            </AdminStatusBadge>
                          ) : (
                            <>
                              <AdminStatusBadge tone="neutral">
                                Not eligible
                              </AdminStatusBadge>
                              <span className="mt-1 block max-w-xs text-xs text-muted-foreground">
                                {user.eligibility.reason}
                              </span>
                            </>
                          )}
                        </td>
                        <td className="py-3 text-right">
                          {user.eligibility.eligible ? (
                            <Link
                              href={`/admin/payin?userId=${user.id}`}
                              className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                            >
                              Select
                            </Link>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              Not selectable
                            </span>
                          )}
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

  const parsedAmount = rawAmount ? parseMajorUnitsToMinor(rawAmount) : null;
  const amountMinor = parsedAmount?.ok ? parsedAmount.amountMinor : null;
  const preview = await getAdminPayInPreview(rawUserId, amountMinor);
  if (!preview) notFound();

  return (
    <AdminShell activeHref="/admin/payin" user={{ firstName }}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Link
            href="/admin/payin"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            ← Choose another user
          </Link>
          <Link
            href={`/admin/users/${preview.user.id}`}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            View user detail
          </Link>
        </div>

        <header>
          <p className="text-sm font-medium text-muted-foreground">
            Test salary pay-in
          </p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
            {preview.user.name}
          </h1>
          <p className="mt-1 text-muted-foreground">{preview.user.email}</p>
        </header>

        <div
          role="note"
          className="rounded-[1.25rem] border border-warning/25 bg-warning-muted px-4 py-3 text-sm text-warning"
        >
          Test activity: HePaid test mode has no sandbox virtual-account credit
          simulator, so PaySplit records this pay-in as a test salary credit
          against the user&apos;s salary account and runs the same split engine.
          It is marked as test activity and is not a live salary receipt.
        </div>

        {!preview.eligibility.eligible ? (
          <div
            role="alert"
            className="rounded-[1.25rem] border border-destructive/20 bg-destructive/[0.06] px-4 py-3 text-sm text-destructive"
          >
            This user is not eligible for a pay-in:{" "}
            {preview.eligibility.reason}
          </div>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-2">
          <section
            aria-labelledby="payin-account-heading"
            className={settingsCardClass}
          >
            <h2
              id="payin-account-heading"
              className="font-display text-xl font-semibold tracking-[-0.02em]"
            >
              Salary account
            </h2>
            {preview.salaryAccount ? (
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted-foreground">Status</dt>
                  <dd className="mt-1 text-foreground">
                    {
                      ADMIN_SALARY_ACCOUNT_STATUS_LABELS[
                        preview.salaryAccount.status
                      ]
                    }
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Bank</dt>
                  <dd className="mt-1 text-foreground">
                    {preview.salaryAccount.bankName ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Account</dt>
                  <dd className="mt-1 text-foreground">
                    {preview.salaryAccount.accountNumberMasked ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Account name</dt>
                  <dd className="mt-1 text-foreground">
                    {preview.salaryAccount.accountName ?? "—"}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="mt-4 text-sm text-muted-foreground">
                No salary account.
              </p>
            )}
          </section>

          <section
            aria-labelledby="payin-review-heading"
            className={settingsCardClass}
          >
            <h2
              id="payin-review-heading"
              className="font-display text-xl font-semibold tracking-[-0.02em]"
            >
              Preview the split
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Optional: enter an amount to see how the active rules would
              allocate it before submitting.
            </p>
            <form
              method="get"
              action="/admin/payin"
              className="mt-4 flex flex-wrap items-end gap-3"
            >
              <input type="hidden" name="userId" value={preview.user.id} />
              <div className="min-w-[10rem] flex-1 space-y-2">
                <label
                  htmlFor="previewAmount"
                  className="text-[0.8125rem] font-medium text-foreground"
                >
                  Amount to preview ({preview.currency})
                </label>
                <input
                  id="previewAmount"
                  name="amount"
                  inputMode="decimal"
                  defaultValue={rawAmount}
                  placeholder="50000"
                  className={inputClass}
                />
              </div>
              <button
                type="submit"
                className="h-12 rounded-xl border border-border bg-background px-5 text-sm font-semibold text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                Preview split
              </button>
            </form>
            {rawAmount && parsedAmount && !parsedAmount.ok ? (
              <p role="alert" className="mt-3 text-sm text-destructive">
                {parsedAmount.error}
              </p>
            ) : null}
            {preview.totals ? (
              <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-xs text-muted-foreground">Requested</dt>
                  <dd className="mt-1 font-medium text-foreground">
                    {formatMinorUnits(
                      preview.totals.requestedMinor,
                      preview.currency,
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Allocated</dt>
                  <dd className="mt-1 font-medium text-foreground">
                    {formatMinorUnits(
                      preview.totals.allocatedMinor,
                      preview.currency,
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Skipped</dt>
                  <dd className="mt-1 font-medium text-foreground">
                    {formatMinorUnits(
                      preview.totals.skippedMinor,
                      preview.currency,
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Remainder</dt>
                  <dd className="mt-1 font-medium text-foreground">
                    {formatMinorUnits(
                      preview.totals.remainderMinor,
                      preview.currency,
                    )}
                  </dd>
                </div>
              </dl>
            ) : null}
          </section>
        </div>

        <section
          aria-labelledby="payin-rules-heading"
          className={settingsCardClass}
        >
          <h2
            id="payin-rules-heading"
            className="font-display text-xl font-semibold tracking-[-0.02em]"
          >
            Active split rules
          </h2>
          {preview.activeRules.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">
              This user has no active split rules. A salary credit would remain
              entirely in the salary account.
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Priority
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">Rule</th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Destination
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Allocation
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Requested
                    </th>
                    <th scope="col" className="py-2 font-medium">Allocated</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.activeRules.map((rule) => (
                    <tr
                      key={rule.ruleId}
                      className="border-b border-border/60 align-top last:border-b-0"
                    >
                      <td className="py-2.5 pr-3 text-muted-foreground">
                        {rule.priority}
                      </td>
                      <td className="py-2.5 pr-3 font-medium text-foreground">
                        {rule.ruleName}
                      </td>
                      <td className="py-2.5 pr-3 text-foreground">
                        {rule.destinationName}
                        <span className="block text-xs text-muted-foreground">
                          {rule.destinationType === "wallet"
                            ? "Wallet"
                            : "Beneficiary"}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-foreground">
                        {formatRuleValue(rule.method, rule.value)}
                      </td>
                      <td className="py-2.5 pr-3 text-foreground">
                        {rule.requestedMinor === null
                          ? "—"
                          : formatMinorUnits(
                              rule.requestedMinor,
                              preview.currency,
                            )}
                      </td>
                      <td className="py-2.5 text-foreground">
                        {rule.allocatedMinor === null
                          ? "—"
                          : formatMinorUnits(
                              rule.allocatedMinor,
                              preview.currency,
                            )}
                        {rule.status === "skipped" ? (
                          <span className="block text-xs text-muted-foreground">
                            Skipped
                            {rule.skipReason
                              ? `: ${rule.skipReason.replaceAll("_", " ")}`
                              : ""}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section
          aria-labelledby="payin-submit-heading"
          className={settingsCardClass}
        >
          <h2
            id="payin-submit-heading"
            className="font-display text-xl font-semibold tracking-[-0.02em]"
          >
            Submit test pay-in
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            PaySplit will record a confirmed test salary payment for the
            selected user, run the same split engine, and show the per-rule
            result on the run page.
          </p>
          {preview.ready ? (
            <AdminPayInForm
              userId={preview.user.id}
              currency={preview.currency}
            />
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">
              Fix the eligibility issue above before submitting a pay-in.
            </p>
          )}
        </section>
      </div>
    </AdminShell>
  );
}
