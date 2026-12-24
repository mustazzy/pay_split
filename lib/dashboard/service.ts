import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { getAccountBalance } from "@/lib/ledger/balances";
import { getLedgerAccountByCode } from "@/lib/ledger/accounts";
import { userSalaryAccountCode } from "@/lib/ledger/constants";
import { getProfile } from "@/lib/profile/service";
import {
  computeNextExpectedSalaryDate,
  getLagosCalendarDate,
} from "@/lib/profile/expected-salary";
import { listSplitExecutions } from "@/lib/splits/history";
import { previewManualSplit } from "@/lib/splits/service";
import { listWallets } from "@/lib/wallets/service";
import type {
  DashboardExpectedDatesView,
  DashboardMetricsView,
  DashboardPromptView,
  DashboardRunNowBlocker,
  DashboardRunNowView,
  DashboardSplitActivityView,
  DashboardSplitStatus,
  DashboardSummaryView,
  DashboardTransactionStatus,
  DashboardTransactionType,
  DashboardTransactionView,
  DashboardWalletView,
} from "./view-types";

const DEFAULT_CURRENCY = "NGN";
const RECENT_TRANSACTION_LIMIT = 6;
const SPLIT_ACTIVITY_LIMIT = 5;
const LAGOS_OFFSET_MS = 60 * 60 * 1000;

const WALLET_CATEGORY_LABELS: Record<string, string> = {
  savings: "Savings",
  emergency: "Emergency",
  rent: "Rent",
  bills: "Bills",
  education: "Education",
  travel: "Travel",
  investment: "Investment",
  other: "Other",
};

const TRANSACTION_TYPE_META: Record<
  DashboardTransactionType,
  { label: string; kind: DashboardTransactionView["kind"] }
> = {
  salary_received: { label: "Salary received", kind: "income" },
  wallet_allocation: { label: "Wallet allocation", kind: "internal" },
  beneficiary_transfer: { label: "Beneficiary transfer", kind: "external" },
  wallet_to_salary: { label: "Wallet to salary", kind: "internal" },
  fee: { label: "Provider fee", kind: "adjustment" },
  reversal: { label: "Reversal", kind: "adjustment" },
  refund: { label: "Refund", kind: "adjustment" },
};

const TRANSACTION_STATUS_LABELS: Record<DashboardTransactionStatus, string> = {
  pending: "Pending",
  processing: "Processing",
  succeeded: "Completed",
  failed: "Failed",
  reversed: "Reversed",
};

const SPLIT_STATUS_LABELS: Record<DashboardSplitStatus, string> = {
  pending: "Pending",
  processing: "Processing",
  successful: "Completed",
  partially_completed: "Partially completed",
  failed: "Failed",
};

const TRIGGER_LABELS: Record<DashboardSplitActivityView["trigger"], string> = {
  automatic: "Automatic",
  manual: "Run now",
  admin: "Admin pay-in",
};

interface DashboardPeriod {
  label: string;
  start: Date;
  end: Date;
  startIso: string;
  endIso: string;
}

function assertUserId(userId: string): void {
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new Error("A user id is required to load the dashboard.");
  }
}

function buildCurrentPeriod(now: Date): DashboardPeriod {
  const { year, month } = getLagosCalendarDate(now);
  const start = new Date(Date.UTC(year, month - 1, 1) - LAGOS_OFFSET_MS);
  const end = new Date(Date.UTC(year, month, 1) - LAGOS_OFFSET_MS);
  const label = new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 15)));
  return {
    label,
    start,
    end,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

function parseCount(value: string | number | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toMinor(value: string | number | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isSafeInteger(parsed) ? parsed : Math.trunc(parsed);
}

function buildExpectedDates(
  expectedSalaryDay: number | null,
  now: Date,
): DashboardExpectedDatesView {
  if (expectedSalaryDay === null) {
    return {
      expectedSalaryDay: null,
      nextExpectedSalaryDate: null,
      nextExpectedSplitDate: null,
    };
  }
  const nextDate = computeNextExpectedSalaryDate(expectedSalaryDay, now);
  return {
    expectedSalaryDay,
    nextExpectedSalaryDate: nextDate,
    nextExpectedSplitDate: nextDate,
  };
}

function toWalletView(
  wallet: Awaited<ReturnType<typeof listWallets>>[number],
): DashboardWalletView {
  return {
    id: wallet.id,
    name: wallet.name,
    category: wallet.category,
    categoryLabel: WALLET_CATEGORY_LABELS[wallet.category] ?? wallet.category,
    currency: wallet.currency,
    availableBalanceMinor: wallet.balance.availableBalanceMinor,
    postedBalanceMinor: wallet.balance.postedBalanceMinor,
    pendingHoldMinor: wallet.balance.pendingHoldMinor,
    targetAmountMinor: wallet.targetAmountMinor,
    targetPercentComplete: wallet.targetProgress?.percentComplete ?? null,
    linkedRuleName: wallet.linkedRule?.name ?? null,
  };
}

function toSplitActivityView(
  execution: Awaited<ReturnType<typeof listSplitExecutions>>["executions"][number],
): DashboardSplitActivityView {
  return {
    id: execution.id,
    reference: execution.reference,
    trigger: execution.trigger,
    triggerLabel: TRIGGER_LABELS[execution.trigger],
    status: execution.status,
    statusLabel: SPLIT_STATUS_LABELS[execution.status],
    currency: execution.currency,
    sourceAmountMinor: execution.sourceAmountMinor,
    allocatedWalletMinor: execution.allocatedWalletMinor,
    allocatedBeneficiaryMinor: execution.allocatedBeneficiaryMinor,
    totalAllocatedMinor:
      execution.allocatedWalletMinor + execution.allocatedBeneficiaryMinor,
    skippedMinor: execution.skippedMinor,
    pendingMinor: execution.pendingMinor,
    remainderMinor: execution.remainderMinor,
    failureReason: execution.failureReason,
    createdAt: execution.createdAt,
    completedAt: execution.completedAt,
  };
}

function toTransactionView(
  transaction: typeof schema.ledgerTransactions.$inferSelect,
): DashboardTransactionView {
  const type = transaction.type as DashboardTransactionType;
  const meta = TRANSACTION_TYPE_META[type] ?? {
    label: transaction.type,
    kind: "adjustment" as const,
  };
  return {
    id: transaction.id,
    reference: transaction.reference,
    type,
    typeLabel: meta.label,
    kind: meta.kind,
    status: transaction.status,
    statusLabel: TRANSACTION_STATUS_LABELS[transaction.status],
    amountMinor: transaction.amountMinor,
    currency: transaction.currency,
    description: transaction.description,
    statusReason: transaction.statusReason,
    createdAt: transaction.createdAt.toISOString(),
    completedAt: transaction.completedAt?.toISOString() ?? null,
  };
}

function buildPrompts(input: {
  expectedSalaryDay: number | null;
  walletCount: number;
  activeRuleCount: number;
}): DashboardPromptView[] {
  const prompts: DashboardPromptView[] = [];
  if (input.expectedSalaryDay === null) {
    prompts.push({
      key: "expected_payday",
      title: "Set your expected payday",
      description:
        "Add the day you usually receive salary so PaySplit can show your next expected salary and split date.",
      actionLabel: "Set payday in settings",
      actionHref: "/settings",
      tone: "info",
    });
  }
  if (input.walletCount === 0) {
    prompts.push({
      key: "wallet",
      title: "Create your first wallet",
      description:
        "Wallets give part of each confirmed salary a named place to go, like savings or rent.",
      actionLabel: "Create a wallet",
      actionHref: "/wallets",
      tone: "action",
    });
  }
  if (input.activeRuleCount === 0) {
    prompts.push({
      key: "split_rule",
      title: "Create and activate a split rule",
      description:
        "Split rules decide how each confirmed salary is shared between your wallets and beneficiaries.",
      actionLabel: "Set up a split rule",
      actionHref: "/split",
      tone: "action",
    });
  }
  return prompts;
}

async function buildRunNowView(
  userId: string,
  input: {
    kycStatus: string;
    salaryRemainingMinor: number;
    currency: string;
  },
): Promise<DashboardRunNowView> {
  if (input.kycStatus !== "approved") {
    return {
      eligible: false,
      blockers: ["KYC_NOT_APPROVED"],
      currency: input.currency,
      availableBalanceMinor: input.salaryRemainingMinor,
      totalRequestedMinor: 0,
      totalAllocatedMinor: 0,
      remainderMinor: 0,
      allocationCount: 0,
      message: "Verify your identity to unlock Run Now.",
    };
  }

  try {
    const preview = await previewManualSplit(userId);
    return {
      eligible: preview.canRun,
      blockers: preview.blockers as DashboardRunNowBlocker[],
      currency: preview.currency,
      availableBalanceMinor: preview.availableBalanceMinor,
      totalRequestedMinor: preview.totalRequestedMinor,
      totalAllocatedMinor: preview.totalAllocatedMinor,
      remainderMinor: preview.remainderMinor,
      allocationCount: preview.allocations.length,
      message: preview.message,
    };
  } catch {
    return {
      eligible: false,
      blockers: [],
      currency: input.currency,
      availableBalanceMinor: input.salaryRemainingMinor,
      totalRequestedMinor: 0,
      totalAllocatedMinor: 0,
      remainderMinor: 0,
      allocationCount: 0,
      message: "Run Now is temporarily unavailable. Try again shortly.",
    };
  }
}

export interface DashboardMetricsOptions {
  now?: Date;
}

/**
 * Aggregate the dashboard from the same authoritative services and ledger
 * tables used by the customer APIs. Internal wallet allocations are never
 * counted as new income, and pending/failed/reversed transactions are never
 * included in successful balance or allocation totals.
 */
export async function getDashboardMetrics(
  userId: string,
  options: DashboardMetricsOptions = {},
): Promise<DashboardMetricsView> {
  assertUserId(userId);
  const now = options.now ?? new Date();
  const period = buildCurrentPeriod(now);
  const db = getDb();

  const [
    profile,
    wallets,
    splitHistory,
    salaryBalance,
    salaryPaymentAggregate,
    allocationAggregate,
    activeRuleAggregate,
    recentTransactionRows,
  ] = await Promise.all([
    getProfile(userId),
    listWallets(userId),
    listSplitExecutions(userId, { limit: SPLIT_ACTIVITY_LIMIT }),
    (async () => {
      const ledgerAccount = await getLedgerAccountByCode(
        userSalaryAccountCode(userId),
      );
      if (!ledgerAccount) return null;
      return getAccountBalance(ledgerAccount.id);
    })(),
    (async () => {
      const [row] = await db
        .select({
          totalAll: sql<string>`coalesce(sum(${schema.salaryPayments.amountMinor}), 0)::text`,
          totalPeriod: sql<string>`coalesce(sum(${schema.salaryPayments.amountMinor}) filter (where ${schema.salaryPayments.confirmedAt} >= ${period.startIso}::timestamptz and ${schema.salaryPayments.confirmedAt} < ${period.endIso}::timestamptz), 0)::text`,
          countAll: sql<string>`count(*)::text`,
        })
        .from(schema.salaryPayments)
        .where(
          and(
            eq(schema.salaryPayments.userId, userId),
            eq(schema.salaryPayments.status, "confirmed"),
          ),
        );
      return row;
    })(),
    (async () => {
      const [row] = await db
        .select({
          total: sql<string>`coalesce(sum(${schema.ledgerTransactions.amountMinor}), 0)::text`,
        })
        .from(schema.ledgerTransactions)
        .where(
          and(
            eq(schema.ledgerTransactions.userId, userId),
            eq(schema.ledgerTransactions.status, "succeeded"),
            inArray(schema.ledgerTransactions.type, [
              "wallet_allocation",
              "beneficiary_transfer",
            ]),
          ),
        );
      return row;
    })(),
    (async () => {
      const [row] = await db
        .select({
          count: sql<string>`count(*)::text`,
        })
        .from(schema.splitRules)
        .where(
          and(
            eq(schema.splitRules.userId, userId),
            eq(schema.splitRules.status, "active"),
            isNull(schema.splitRules.deletedAt),
          ),
        );
      return row;
    })(),
    db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.userId, userId))
      .orderBy(
        desc(schema.ledgerTransactions.createdAt),
        desc(schema.ledgerTransactions.id),
      )
      .limit(RECENT_TRANSACTION_LIMIT),
  ]);

  const walletViews = wallets.map(toWalletView);
  const totalWalletBalanceMinor = walletViews.reduce(
    (sum, wallet) => sum + wallet.availableBalanceMinor,
    0,
  );
  const salaryRemainingMinor = Math.max(
    0,
    salaryBalance?.availableBalanceMinor ?? 0,
  );
  const salaryPendingHoldMinor = Math.max(
    0,
    salaryBalance?.pendingHoldMinor ?? 0,
  );
  const currency = salaryBalance?.currency ?? DEFAULT_CURRENCY;

  const totalConfirmedSalaryMinor = toMinor(
    salaryPaymentAggregate?.totalAll,
  );
  const salaryReceivedThisPeriodMinor = toMinor(
    salaryPaymentAggregate?.totalPeriod,
  );
  const confirmedSalaryCount = parseCount(salaryPaymentAggregate?.countAll);

  const summary: DashboardSummaryView = {
    currency,
    periodLabel: period.label,
    periodStart: period.startIso,
    periodEnd: period.endIso,
    salaryReceivedThisPeriodMinor,
    totalConfirmedSalaryMinor,
    hasConfirmedSalary: confirmedSalaryCount > 0,
    totalSuccessfullyAllocatedMinor: toMinor(allocationAggregate?.total),
    totalWalletBalanceMinor,
    walletCount: walletViews.length,
    salaryRemainingMinor,
    salaryPendingHoldMinor,
  };

  const expectedDates = buildExpectedDates(
    profile.expectedSalaryDay,
    now,
  );
  const activeRuleCount = parseCount(activeRuleAggregate?.count);
  const runNow = await buildRunNowView(userId, {
    kycStatus: profile.kycStatus,
    salaryRemainingMinor,
    currency,
  });

  return {
    summary,
    expectedDates,
    splitActivity: splitHistory.executions.map(toSplitActivityView),
    wallets: walletViews,
    recentTransactions: recentTransactionRows.map(toTransactionView),
    runNow,
    prompts: buildPrompts({
      expectedSalaryDay: profile.expectedSalaryDay,
      walletCount: walletViews.length,
      activeRuleCount,
    }),
    generatedAt: now.toISOString(),
  };
}
