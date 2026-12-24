import "server-only";
import {
  and,
  desc,
  eq,
  ilike,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { getCountry } from "@/lib/profile/countries";
import { listTransactions } from "@/lib/transactions/service";
import { listSplitExecutions } from "@/lib/splits/history";
import { maskAccountNumber } from "@/lib/security/masking";
import { derivePayInEligibility } from "./eligibility";
import { getAdminUserDestinations } from "./destinations";
import type {
  AdminEligibility,
  AdminExecutionSummaryView,
  AdminOverviewView,
  AdminRecentTransactionView,
  AdminSalaryTransactionView,
  AdminUserDetailView,
  AdminUserListView,
  AdminUserProfileView,
  AdminUserSalaryAccountView,
  AdminUserSummary,
  AdminUserVerificationView,
} from "./view-types";

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

export interface ListAdminUsersQuery {
  q?: string;
  eligibility?: "all" | "eligible" | "ineligible";
  limit?: number;
  offset?: number;
}

function normalizeLimit(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.trunc(value)));
}

function normalizeOffset(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.trunc(value));
}

function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function eligibilityFromRow(
  kycStatus: AdminUserSummary["kycStatus"] | null | undefined,
  salaryAccountStatus: string | null | undefined,
  accountNumber: string | null | undefined,
): AdminEligibility {
  return derivePayInEligibility({
    kycStatus: kycStatus ?? "not_started",
    hasSalaryAccount: Boolean(salaryAccountStatus),
    salaryAccountStatus: salaryAccountStatus ?? null,
    hasAccountNumber: Boolean(accountNumber),
  });
}

function toUserSummary(row: {
  id: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string;
  emailVerified: boolean;
  createdAt: Date;
  kycStatus: AdminUserSummary["kycStatus"] | null;
  salaryAccountStatus: AdminUserSummary["salaryAccountStatus"] | null;
  accountNumber: string | null;
}): AdminUserSummary {
  const kycStatus = row.kycStatus ?? "not_started";
  return {
    id: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    name: row.name,
    email: row.email,
    emailVerified: row.emailVerified,
    kycStatus,
    verified: kycStatus === "approved",
    salaryAccountStatus: row.salaryAccountStatus ?? null,
    salaryAccountNumberMasked: row.accountNumber
      ? maskAccountNumber(row.accountNumber)
      : null,
    eligibility: eligibilityFromRow(
      kycStatus,
      row.salaryAccountStatus,
      row.accountNumber,
    ),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * FR-30 platform totals. Counts only customer accounts (admins are not part of
 * the platform user population).
 */
export async function getAdminOverview(): Promise<AdminOverviewView> {
  const db = getDb();
  const [customerTotals] = await db
    .select({
      registered: sql<string>`count(*)::text`,
      verified: sql<string>`count(*) filter (where ${schema.userProfiles.kycStatus} = 'approved')::text`,
    })
    .from(schema.users)
    .leftJoin(
      schema.userProfiles,
      eq(schema.userProfiles.userId, schema.users.id),
    )
    .where(eq(schema.users.role, "customer"));

  const [salaryTotals] = await db
    .select({
      count: sql<string>`count(*)::text`,
      totalMinor: sql<string>`coalesce(sum(${schema.salaryPayments.amountMinor}), 0)::text`,
    })
    .from(schema.salaryPayments)
    .where(eq(schema.salaryPayments.status, "confirmed"));

  const registeredUsers = Number(customerTotals?.registered ?? "0");
  const verifiedUsers = Number(customerTotals?.verified ?? "0");

  return {
    totals: {
      registeredUsers,
      verifiedUsers,
      unverifiedUsers: Math.max(0, registeredUsers - verifiedUsers),
      confirmedSalaryCount: Number(salaryTotals?.count ?? "0"),
      confirmedSalaryTotalMinor: Number(salaryTotals?.totalMinor ?? "0"),
    },
    currency: "NGN",
  };
}

/**
 * Searchable customer list with verification status, pay-in eligibility and
 * the reason when a user cannot be selected for a pay-in.
 */
export async function listAdminUsers(
  query: ListAdminUsersQuery = {},
): Promise<AdminUserListView> {
  const db = getDb();
  const limit = normalizeLimit(query.limit);
  const offset = normalizeOffset(query.offset);
  const eligibility = query.eligibility ?? "all";

  const filters: SQL[] = [eq(schema.users.role, "customer")];
  const term = query.q?.trim();
  if (term) {
    const pattern = likePattern(term);
    const search = or(
      ilike(schema.users.name, pattern),
      ilike(schema.users.email, pattern),
      ilike(schema.users.firstName, pattern),
      ilike(schema.users.lastName, pattern),
    );
    if (search) filters.push(search);
  }

  const eligibleSql = sql`(
    ${schema.userProfiles.kycStatus} = 'approved'
    and ${schema.salaryAccounts.status} = 'active'
    and ${schema.salaryAccounts.accountNumber} is not null
  )`;
  if (eligibility === "eligible") {
    filters.push(sql`coalesce(${eligibleSql}, false)`);
  } else if (eligibility === "ineligible") {
    filters.push(sql`not coalesce(${eligibleSql}, false)`);
  }

  const where = and(...filters);

  const [countRow] = await db
    .select({ total: sql<string>`count(*)::text` })
    .from(schema.users)
    .leftJoin(
      schema.userProfiles,
      eq(schema.userProfiles.userId, schema.users.id),
    )
    .leftJoin(
      schema.salaryAccounts,
      eq(schema.salaryAccounts.userId, schema.users.id),
    )
    .where(where);
  const total = Number(countRow?.total ?? "0");

  const rows = await db
    .select({
      id: schema.users.id,
      firstName: schema.users.firstName,
      lastName: schema.users.lastName,
      name: schema.users.name,
      email: schema.users.email,
      emailVerified: schema.users.emailVerified,
      createdAt: schema.users.createdAt,
      kycStatus: schema.userProfiles.kycStatus,
      salaryAccountStatus: schema.salaryAccounts.status,
      accountNumber: schema.salaryAccounts.accountNumber,
    })
    .from(schema.users)
    .leftJoin(
      schema.userProfiles,
      eq(schema.userProfiles.userId, schema.users.id),
    )
    .leftJoin(
      schema.salaryAccounts,
      eq(schema.salaryAccounts.userId, schema.users.id),
    )
    .where(where)
    .orderBy(desc(schema.users.createdAt), desc(schema.users.id))
    .limit(limit)
    .offset(offset);

  return {
    users: rows.map(toUserSummary),
    pagination: {
      limit,
      offset,
      total,
      hasMore: offset + rows.length < total,
    },
  };
}

function toSalaryAccountView(
  account: typeof schema.salaryAccounts.$inferSelect,
): AdminUserSalaryAccountView {
  return {
    id: account.id,
    status: account.status,
    bankName: account.bankName,
    bankCode: account.bankCode,
    accountName: account.accountName,
    accountNumberMasked: account.accountNumber
      ? maskAccountNumber(account.accountNumber)
      : null,
    currency: account.currency,
    provisionedAt: account.provisionedAt?.toISOString() ?? null,
    createdAt: account.createdAt.toISOString(),
  };
}

function toSalaryTransactionView(
  payment: typeof schema.salaryPayments.$inferSelect,
  account: typeof schema.salaryAccounts.$inferSelect | null,
  user: { firstName: string; lastName: string; name: string; email: string },
): AdminSalaryTransactionView {
  return {
    id: payment.id,
    userId: payment.userId,
    userName: user.name || `${user.firstName} ${user.lastName}`.trim(),
    userEmail: user.email,
    salaryAccountMasked: account?.accountNumber
      ? maskAccountNumber(account.accountNumber)
      : null,
    provider: payment.provider,
    providerReference: payment.providerReference,
    providerTransactionId: payment.providerTransactionId,
    amountMinor: payment.amountMinor,
    feeMinor: payment.feeMinor,
    currency: payment.currency,
    status: payment.status,
    paidAt: payment.paidAt?.toISOString() ?? null,
    confirmedAt: payment.confirmedAt?.toISOString() ?? null,
    createdAt: payment.createdAt.toISOString(),
  };
}

export async function getAdminUserDetail(
  userId: string,
): Promise<AdminUserDetailView | null> {
  const db = getDb();
  const [userRow] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!userRow) return null;

  const [[profileRow], [accountRow], [verificationRow]] = await Promise.all([
    db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, userId))
      .limit(1),
    db
      .select()
      .from(schema.salaryAccounts)
      .where(eq(schema.salaryAccounts.userId, userId))
      .limit(1),
    db
      .select()
      .from(schema.kycVerifications)
      .where(eq(schema.kycVerifications.userId, userId))
      .orderBy(desc(schema.kycVerifications.createdAt))
      .limit(1),
  ]);

  const kycStatus = profileRow?.kycStatus ?? "not_started";
  const eligibility = derivePayInEligibility({
    kycStatus,
    hasSalaryAccount: Boolean(accountRow),
    salaryAccountStatus: accountRow?.status ?? null,
    hasAccountNumber: Boolean(accountRow?.accountNumber),
  });

  const profile: AdminUserProfileView = {
    countryCode: profileRow?.countryCode ?? null,
    countryName: getCountry(profileRow?.countryCode)?.name ?? null,
    phone: profileRow?.phone ?? null,
    expectedSalaryDay: profileRow?.expectedSalaryDay ?? null,
    kycStatus,
    createdAt: profileRow?.createdAt.toISOString() ?? userRow.createdAt.toISOString(),
  };

  const verification: AdminUserVerificationView | null = verificationRow
    ? {
        id: verificationRow.id,
        idType: verificationRow.idType,
        idLast4: verificationRow.idLast4,
        status: verificationRow.status,
        livenessStatus: verificationRow.livenessStatus,
        submittedAt: verificationRow.submittedAt?.toISOString() ?? null,
        approvedAt: verificationRow.approvedAt?.toISOString() ?? null,
        failureReason: verificationRow.failureReason,
      }
    : null;

  const [
    destinations,
    salaryPaymentRows,
    transactionPage,
    executionPage,
  ] = await Promise.all([
    getAdminUserDestinations(userId),
    db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, userId))
      .orderBy(desc(schema.salaryPayments.createdAt))
      .limit(10),
    listTransactions(userId, { limit: 8 }),
    listSplitExecutions(userId, { limit: 8 }),
  ]);

  const recentTransactions: AdminRecentTransactionView[] =
    transactionPage.transactions.map((transaction) => ({
      id: transaction.id,
      reference: transaction.reference,
      type: transaction.type,
      status: transaction.status,
      amountMinor: transaction.amountMinor,
      currency: transaction.currency,
      description: transaction.description,
      createdAt: transaction.createdAt,
    }));

  const recentExecutions: AdminExecutionSummaryView[] =
    executionPage.executions.map((execution) => ({
      id: execution.id,
      reference: execution.reference,
      trigger: execution.trigger,
      status: execution.status,
      sourceAmountMinor: execution.sourceAmountMinor,
      remainderMinor: execution.remainderMinor,
      currency: execution.currency,
      createdAt: execution.createdAt,
      completedAt: execution.completedAt,
    }));

  return {
    user: {
      id: userRow.id,
      firstName: userRow.firstName,
      lastName: userRow.lastName,
      name: userRow.name,
      email: userRow.email,
      emailVerified: userRow.emailVerified,
      role: userRow.role,
      createdAt: userRow.createdAt.toISOString(),
    },
    profile,
    verification,
    salaryAccount: accountRow ? toSalaryAccountView(accountRow) : null,
    eligibility,
    destinations,
    salaryTransactions: salaryPaymentRows.map((payment) =>
      toSalaryTransactionView(payment, accountRow ?? null, userRow),
    ),
    recentTransactions,
    recentExecutions,
  };
}

export { toSalaryAccountView, toSalaryTransactionView };
