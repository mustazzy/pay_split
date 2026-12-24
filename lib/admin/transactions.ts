import "server-only";
import {
  and,
  desc,
  eq,
  gte,
  ilike,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { maskAccountNumber } from "@/lib/security/masking";
import { getSplitExecutionDetail } from "@/lib/splits/history";
import type {
  AdminSalaryTransactionDetailView,
  AdminSalaryTransactionListView,
  AdminSalaryTransactionView,
} from "./view-types";

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

export interface ListAdminSalaryTransactionsQuery {
  q?: string;
  status?: "all" | "pending" | "confirmed" | "failed" | "reversed";
  from?: string;
  to?: string;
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

function parseDateOnly(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toSalaryTransactionView(
  payment: typeof schema.salaryPayments.$inferSelect,
  user: { firstName: string; lastName: string; name: string; email: string },
  account: typeof schema.salaryAccounts.$inferSelect | null,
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

/**
 * FR-31: every confirmed (and pending/failed) salary transaction across the
 * platform, searchable by user or provider reference and filterable by date
 * and status.
 */
export async function listAdminSalaryTransactions(
  query: ListAdminSalaryTransactionsQuery = {},
): Promise<AdminSalaryTransactionListView> {
  const db = getDb();
  const limit = normalizeLimit(query.limit);
  const offset = normalizeOffset(query.offset);
  const status = query.status ?? "all";

  const filters: SQL[] = [];
  if (status !== "all") {
    filters.push(eq(schema.salaryPayments.status, status));
  }
  if (query.from) {
    const from = parseDateOnly(query.from);
    if (from) filters.push(gte(schema.salaryPayments.createdAt, from));
  }
  if (query.to) {
    const to = parseDateOnly(query.to);
    if (to) {
      const endExclusive = new Date(to);
      endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
      filters.push(lt(schema.salaryPayments.createdAt, endExclusive));
    }
  }
  const term = query.q?.trim();
  if (term) {
    const pattern = likePattern(term);
    const search = or(
      ilike(schema.users.name, pattern),
      ilike(schema.users.email, pattern),
      ilike(schema.salaryPayments.providerReference, pattern),
      ilike(schema.salaryPayments.providerTransactionId, pattern),
    );
    if (search) filters.push(search);
  }

  const where = filters.length > 0 ? and(...filters) : undefined;

  const [countRow] = await db
    .select({ total: sql<string>`count(*)::text` })
    .from(schema.salaryPayments)
    .innerJoin(schema.users, eq(schema.users.id, schema.salaryPayments.userId))
    .where(where);
  const total = Number(countRow?.total ?? "0");

  const rows = await db
    .select({
      payment: schema.salaryPayments,
      user: {
        firstName: schema.users.firstName,
        lastName: schema.users.lastName,
        name: schema.users.name,
        email: schema.users.email,
      },
      account: schema.salaryAccounts,
    })
    .from(schema.salaryPayments)
    .innerJoin(schema.users, eq(schema.users.id, schema.salaryPayments.userId))
    .leftJoin(
      schema.salaryAccounts,
      eq(schema.salaryAccounts.id, schema.salaryPayments.salaryAccountId),
    )
    .where(where)
    .orderBy(
      desc(schema.salaryPayments.createdAt),
      desc(schema.salaryPayments.id),
    )
    .limit(limit)
    .offset(offset);

  return {
    transactions: rows.map((row) =>
      toSalaryTransactionView(row.payment, row.user, row.account),
    ),
    pagination: {
      limit,
      offset,
      total,
      hasMore: offset + rows.length < total,
    },
  };
}

/**
 * FR-31 detail with the provider reference, sender snapshot and the split
 * execution that the salary payment triggered (including skipped/failed
 * allocations and their reasons).
 */
export async function getAdminSalaryTransactionDetail(
  transactionId: string,
): Promise<AdminSalaryTransactionDetailView | null> {
  const db = getDb();
  const [row] = await db
    .select({
      payment: schema.salaryPayments,
      user: {
        firstName: schema.users.firstName,
        lastName: schema.users.lastName,
        name: schema.users.name,
        email: schema.users.email,
      },
      account: schema.salaryAccounts,
    })
    .from(schema.salaryPayments)
    .innerJoin(schema.users, eq(schema.users.id, schema.salaryPayments.userId))
    .leftJoin(
      schema.salaryAccounts,
      eq(schema.salaryAccounts.id, schema.salaryPayments.salaryAccountId),
    )
    .where(eq(schema.salaryPayments.id, transactionId))
    .limit(1);
  if (!row) return null;

  const [execution] = await db
    .select({ id: schema.splitExecutions.id })
    .from(schema.splitExecutions)
    .where(eq(schema.splitExecutions.salaryPaymentId, row.payment.id))
    .limit(1);

  const runRows = await db
    .select({ id: schema.adminRuns.id })
    .from(schema.adminRuns)
    .where(eq(schema.adminRuns.salaryPaymentId, row.payment.id));

  const splitExecution = execution
    ? await getSplitExecutionDetail(row.payment.userId, execution.id)
    : null;

  return {
    ...toSalaryTransactionView(row.payment, row.user, row.account),
    sender: row.payment.sender
      ? {
          accountName: row.payment.sender.accountName ?? null,
          bankCode: row.payment.sender.bankCode ?? null,
          accountNumberMasked: row.payment.sender.accountNumberMasked ?? null,
        }
      : null,
    splitExecution,
    adminRunIds: runRows.map((run) => run.id),
  };
}
