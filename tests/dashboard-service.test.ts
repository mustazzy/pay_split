import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import { getDashboardMetrics } from "@/lib/dashboard/service";
import {
  ensurePlatformAccounts,
  ensureUserSalaryAccount,
  ensureWalletAccount,
} from "@/lib/ledger/accounts";
import { postLedgerTransaction, reverseLedgerTransaction } from "@/lib/ledger/posting";
import { transitionLedgerTransaction } from "@/lib/ledger/transitions";
import { createTestDb } from "./helpers/db";

const { db, client } = createTestDb();
const createdUserIds: string[] = [];

type KycStatus = (typeof schema.userProfiles.$inferSelect)["kycStatus"];

async function createUser(
  options: {
    kycStatus?: KycStatus;
    expectedSalaryDay?: number | null;
  } = {},
) {
  const userId = randomUUID();
  const now = new Date();
  const [user] = await db
    .insert(schema.users)
    .values({
      id: userId,
      email: `dashboard-test-${userId}@example.test`,
      firstName: "Dash",
      lastName: "Tester",
      name: "Dash Tester",
      emailVerified: true,
    })
    .returning();
  createdUserIds.push(userId);
  await db.insert(schema.userProfiles).values({
    userId,
    countryCode: "NG",
    phone: "08012345678",
    phoneE164: "+2348012345678",
    kycStatus: options.kycStatus ?? "not_started",
    expectedSalaryDay: options.expectedSalaryDay ?? null,
    updatedAt: now,
  });
  return user;
}

async function createSalaryAccount(userId: string) {
  const now = new Date();
  const [account] = await db
    .insert(schema.salaryAccounts)
    .values({
      userId,
      provider: "hepaid",
      providerAccountId: `va-${randomUUID()}`,
      providerReference: `salary_${userId}`,
      currency: "NGN",
      bankCode: "035",
      bankName: "Wema Bank",
      accountNumber: "0012345678",
      accountName: "Dash Tester",
      status: "active",
      provisionedAt: now,
    })
    .returning();
  return account;
}

async function createWalletRow(
  userId: string,
  input: {
    name: string;
    category?: (typeof schema.walletCategoryEnum.enumValues)[number];
    targetAmountMinor?: number | null;
  },
) {
  const [wallet] = await db
    .insert(schema.wallets)
    .values({
      userId,
      name: input.name,
      category: input.category ?? "savings",
      targetAmountMinor: input.targetAmountMinor ?? null,
    })
    .returning();
  return wallet;
}

async function createSalaryPayment(
  input: {
    userId: string;
    salaryAccountId: string;
    amountMinor: number;
    status: (typeof schema.salaryPaymentStatusEnum.enumValues)[number];
    confirmedAt?: Date | null;
    createdAt?: Date;
  },
) {
  const createdAt = input.createdAt ?? input.confirmedAt ?? new Date();
  const [payment] = await db
    .insert(schema.salaryPayments)
    .values({
      userId: input.userId,
      salaryAccountId: input.salaryAccountId,
      provider: "hepaid",
      providerTransactionId: `txn-${randomUUID()}`,
      providerReference: `va-${randomUUID()}`,
      amountMinor: input.amountMinor,
      feeMinor: 0,
      currency: "NGN",
      status: input.status,
      confirmedAt: input.confirmedAt ?? null,
      paidAt: input.confirmedAt ?? createdAt,
      createdAt,
      updatedAt: createdAt,
    })
    .returning();
  return payment;
}

async function createSplitExecutionRow(input: {
  userId: string;
  trigger: "automatic" | "manual" | "admin";
  status: (typeof schema.executionStatusEnum.enumValues)[number];
  sourceAmountMinor: number;
  allocatedWalletMinor?: number;
  allocatedBeneficiaryMinor?: number;
  skippedMinor?: number;
  pendingMinor?: number;
  remainderMinor?: number;
  createdAt: Date;
  failureReason?: string | null;
}) {
  const [execution] = await db
    .insert(schema.splitExecutions)
    .values({
      userId: input.userId,
      trigger: input.trigger,
      reference: `split:${input.trigger}:${randomUUID()}`,
      currency: "NGN",
      sourceAmountMinor: input.sourceAmountMinor,
      allocatedWalletMinor: input.allocatedWalletMinor ?? 0,
      allocatedBeneficiaryMinor: input.allocatedBeneficiaryMinor ?? 0,
      skippedMinor: input.skippedMinor ?? 0,
      pendingMinor: input.pendingMinor ?? 0,
      remainderMinor: input.remainderMinor ?? 0,
      status: input.status,
      failureReason: input.failureReason ?? null,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
      completedAt:
        input.status === "successful" ||
        input.status === "partially_completed" ||
        input.status === "failed"
          ? input.createdAt
          : null,
    })
    .returning();
  return execution;
}

async function cleanupFixtures() {
  await db.delete(schema.jobs);
  await db.delete(schema.webhookEvents);
  await db
    .delete(schema.auditLogs)
    .where(
      inArray(schema.auditLogs.entityType, [
        "transfer",
        "split_execution",
        "split_rule",
        "wallet",
        "beneficiary",
      ]),
    );

  if (createdUserIds.length === 0) return;
  const ids = [...createdUserIds];

  await db.execute(
    sql`ALTER TABLE "ledger_entries" DISABLE TRIGGER "ledger_entries_no_update_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "ledger_entries" DISABLE TRIGGER "ledger_entries_balance_check"`,
  );
  await db.execute(
    sql`ALTER TABLE "split_executions" DISABLE TRIGGER "split_executions_no_hard_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "split_allocations" DISABLE TRIGGER "split_allocations_no_hard_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "split_rules" DISABLE TRIGGER "split_rules_no_hard_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "wallets" DISABLE TRIGGER "wallets_no_hard_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "beneficiaries" DISABLE TRIGGER "beneficiaries_no_hard_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "transfers" DISABLE TRIGGER "transfers_no_hard_delete"`,
  );

  try {
    await db
      .update(schema.splitAllocations)
      .set({ transferId: null })
      .where(
        inArray(
          schema.splitAllocations.executionId,
          db
            .select({ id: schema.splitExecutions.id })
            .from(schema.splitExecutions)
            .where(inArray(schema.splitExecutions.userId, ids)),
        ),
      );
    await db
      .delete(schema.transfers)
      .where(inArray(schema.transfers.userId, ids));

    const executions = await db
      .select({ id: schema.splitExecutions.id })
      .from(schema.splitExecutions)
      .where(inArray(schema.splitExecutions.userId, ids));
    if (executions.length > 0) {
      await db
        .delete(schema.splitAllocations)
        .where(
          inArray(
            schema.splitAllocations.executionId,
            executions.map((execution) => execution.id),
          ),
        );
    }
    await db
      .delete(schema.splitExecutions)
      .where(inArray(schema.splitExecutions.userId, ids));
    await db
      .delete(schema.splitRules)
      .where(inArray(schema.splitRules.userId, ids));

    const wallets = await db
      .select({ id: schema.wallets.id })
      .from(schema.wallets)
      .where(inArray(schema.wallets.userId, ids));
    const walletIds = wallets.map((wallet) => wallet.id);
    await db
      .delete(schema.beneficiaries)
      .where(inArray(schema.beneficiaries.userId, ids));
    await db.delete(schema.wallets).where(inArray(schema.wallets.userId, ids));

    const transactions = await db
      .select({ id: schema.ledgerTransactions.id })
      .from(schema.ledgerTransactions)
      .where(inArray(schema.ledgerTransactions.userId, ids));
    if (transactions.length > 0) {
      await db
        .delete(schema.ledgerEntries)
        .where(
          inArray(
            schema.ledgerEntries.transactionId,
            transactions.map((transaction) => transaction.id),
          ),
        );
    }
    await db
      .delete(schema.ledgerTransactions)
      .where(inArray(schema.ledgerTransactions.userId, ids));
    await db
      .delete(schema.salaryPayments)
      .where(inArray(schema.salaryPayments.userId, ids));
    await db
      .delete(schema.salaryAccounts)
      .where(inArray(schema.salaryAccounts.userId, ids));
    await db
      .delete(schema.ledgerAccounts)
      .where(
        sql`${schema.ledgerAccounts.ownerType} = 'user' and ${schema.ledgerAccounts.ownerId} in ${sql.raw(`(${ids.map((id) => `'${id}'`).join(",")})`)}`,
      );
    if (walletIds.length > 0) {
      await db
        .delete(schema.ledgerAccounts)
        .where(
          sql`${schema.ledgerAccounts.ownerType} = 'wallet' and ${schema.ledgerAccounts.ownerId} in ${sql.raw(`(${walletIds.map((id) => `'${id}'`).join(",")})`)}`,
        );
    }
    await db
      .delete(schema.userProfiles)
      .where(inArray(schema.userProfiles.userId, ids));
    await db.delete(schema.users).where(inArray(schema.users.id, ids));
  } finally {
    await db.execute(
      sql`ALTER TABLE "transfers" ENABLE TRIGGER "transfers_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "beneficiaries" ENABLE TRIGGER "beneficiaries_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "wallets" ENABLE TRIGGER "wallets_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "split_rules" ENABLE TRIGGER "split_rules_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "split_allocations" ENABLE TRIGGER "split_allocations_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "split_executions" ENABLE TRIGGER "split_executions_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "ledger_entries" ENABLE TRIGGER "ledger_entries_balance_check"`,
    );
    await db.execute(
      sql`ALTER TABLE "ledger_entries" ENABLE TRIGGER "ledger_entries_no_update_delete"`,
    );
  }
}

afterEach(async () => {
  await cleanupFixtures();
  createdUserIds.length = 0;
});

afterAll(async () => {
  await cleanupFixtures();
  await client.end({ timeout: 5 });
});

describe("dashboard aggregation service", () => {
  it("returns zeroed empty states, prompts, KYC blocker and validates user id", async () => {
    const user = await createUser();
    const now = new Date("2026-12-22T10:00:00.000Z");
    const metrics = await getDashboardMetrics(user.id, { now });

    expect(metrics.summary).toMatchObject({
      currency: "NGN",
      periodLabel: "December 2026",
      periodStart: "2026-11-30T23:00:00.000Z",
      periodEnd: "2026-12-31T23:00:00.000Z",
      salaryReceivedThisPeriodMinor: 0,
      totalConfirmedSalaryMinor: 0,
      hasConfirmedSalary: false,
      totalSuccessfullyAllocatedMinor: 0,
      totalWalletBalanceMinor: 0,
      walletCount: 0,
      salaryRemainingMinor: 0,
      salaryPendingHoldMinor: 0,
    });
    expect(metrics.expectedDates).toEqual({
      expectedSalaryDay: null,
      nextExpectedSalaryDate: null,
      nextExpectedSplitDate: null,
    });
    expect(metrics.splitActivity).toEqual([]);
    expect(metrics.wallets).toEqual([]);
    expect(metrics.recentTransactions).toEqual([]);
    expect(metrics.runNow).toMatchObject({
      eligible: false,
      blockers: ["KYC_NOT_APPROVED"],
      availableBalanceMinor: 0,
    });
    expect(metrics.prompts.map((prompt) => prompt.key)).toEqual([
      "expected_payday",
      "wallet",
      "split_rule",
    ]);
    expect(metrics.generatedAt).toBe(now.toISOString());

    await expect(getDashboardMetrics("   ")).rejects.toThrow(
      "A user id is required to load the dashboard.",
    );
  });

  it("matches authoritative ledger and salary records while excluding pending, failed and reversed activity", async () => {
    const user = await createUser({
      kycStatus: "approved",
      expectedSalaryDay: 25,
    });
    const salaryAccount = await createSalaryAccount(user.id);
    const platform = await ensurePlatformAccounts();
    const salaryLedger = await ensureUserSalaryAccount(user.id);

    const walletOne = await createWalletRow(user.id, {
      name: "Rent savings",
      category: "rent",
      targetAmountMinor: 2_000_000,
    });
    const walletTwo = await createWalletRow(user.id, {
      name: "Emergency",
      category: "emergency",
    });
    const walletOneLedger = await ensureWalletAccount(walletOne.id);

    // Confirmed salary payments: current month and prior month.
    await createSalaryPayment({
      userId: user.id,
      salaryAccountId: salaryAccount.id,
      amountMinor: 5_000_000,
      status: "confirmed",
      confirmedAt: new Date("2026-12-05T09:00:00.000Z"),
    });
    await createSalaryPayment({
      userId: user.id,
      salaryAccountId: salaryAccount.id,
      amountMinor: 3_000_000,
      status: "confirmed",
      confirmedAt: new Date("2026-11-20T09:00:00.000Z"),
    });
    // Non-confirmed payments must not count as received salary.
    await createSalaryPayment({
      userId: user.id,
      salaryAccountId: salaryAccount.id,
      amountMinor: 2_000_000,
      status: "pending",
      createdAt: new Date("2026-12-10T09:00:00.000Z"),
    });
    await createSalaryPayment({
      userId: user.id,
      salaryAccountId: salaryAccount.id,
      amountMinor: 1_000_000,
      status: "failed",
      createdAt: new Date("2026-12-11T09:00:00.000Z"),
    });
    await createSalaryPayment({
      userId: user.id,
      salaryAccountId: salaryAccount.id,
      amountMinor: 4_000_000,
      status: "reversed",
      confirmedAt: new Date("2026-12-12T09:00:00.000Z"),
      createdAt: new Date("2026-12-12T09:00:00.000Z"),
    });

    // Posted salary: 5,000,000 current + 3,000,000 prior.
    const salaryCurrent = await postLedgerTransaction({
      reference: "dash-sal-current",
      idempotencyKey: "dash-sal-current",
      type: "salary_received",
      status: "succeeded",
      userId: user.id,
      amountMinor: 5_000_000,
      currency: "NGN",
      description: "Salary received",
      entries: [
        {
          accountId: platform.platform_cash.id,
          direction: "debit",
          amountMinor: 5_000_000,
        },
        {
          accountId: salaryLedger.id,
          direction: "credit",
          amountMinor: 5_000_000,
        },
      ],
    });
    const salaryPrior = await postLedgerTransaction({
      reference: "dash-sal-prior",
      idempotencyKey: "dash-sal-prior",
      type: "salary_received",
      status: "succeeded",
      userId: user.id,
      amountMinor: 3_000_000,
      currency: "NGN",
      description: "Salary received",
      entries: [
        {
          accountId: platform.platform_cash.id,
          direction: "debit",
          amountMinor: 3_000_000,
        },
        {
          accountId: salaryLedger.id,
          direction: "credit",
          amountMinor: 3_000_000,
        },
      ],
    });
    // Pending incoming salary is not available balance or received salary.
    const pendingIncoming = await postLedgerTransaction({
      reference: "dash-sal-pending",
      idempotencyKey: "dash-sal-pending",
      type: "salary_received",
      status: "pending",
      userId: user.id,
      amountMinor: 2_000_000,
      currency: "NGN",
      description: "Pending salary",
      entries: [
        {
          accountId: platform.platform_cash.id,
          direction: "debit",
          amountMinor: 2_000_000,
        },
        {
          accountId: salaryLedger.id,
          direction: "credit",
          amountMinor: 2_000_000,
        },
      ],
    });

    // Successful internal wallet allocation: 1,200,000.
    const walletAllocation = await postLedgerTransaction({
      reference: "dash-wallet-alloc",
      idempotencyKey: "dash-wallet-alloc",
      type: "wallet_allocation",
      status: "succeeded",
      userId: user.id,
      amountMinor: 1_200_000,
      currency: "NGN",
      description: "Split allocation to Rent savings",
      entries: [
        {
          accountId: salaryLedger.id,
          direction: "debit",
          amountMinor: 1_200_000,
        },
        {
          accountId: walletOneLedger.id,
          direction: "credit",
          amountMinor: 1_200_000,
        },
      ],
    });
    // Pending outgoing from wallet reduces wallet available balance only.
    const walletPendingMove = await postLedgerTransaction({
      reference: "dash-wallet-pending",
      idempotencyKey: "dash-wallet-pending",
      type: "wallet_to_salary",
      status: "pending",
      userId: user.id,
      amountMinor: 200_000,
      currency: "NGN",
      description: "Move to salary account",
      entries: [
        {
          accountId: walletOneLedger.id,
          direction: "debit",
          amountMinor: 200_000,
        },
        {
          accountId: salaryLedger.id,
          direction: "credit",
          amountMinor: 200_000,
        },
      ],
    });

    // Successful external beneficiary transfer: 2,000,000.
    const beneficiarySuccess = await postLedgerTransaction({
      reference: "dash-ben-success",
      idempotencyKey: "dash-ben-success",
      type: "beneficiary_transfer",
      status: "succeeded",
      userId: user.id,
      amountMinor: 2_000_000,
      currency: "NGN",
      description: "Beneficiary transfer",
      entries: [
        {
          accountId: salaryLedger.id,
          direction: "debit",
          amountMinor: 2_000_000,
        },
        {
          accountId: platform.beneficiary_payout.id,
          direction: "credit",
          amountMinor: 2_000_000,
        },
      ],
    });

    // Pending beneficiary hold: 700,000 reduces salary available balance.
    const beneficiaryPending = await postLedgerTransaction({
      reference: "dash-ben-pending",
      idempotencyKey: "dash-ben-pending",
      type: "beneficiary_transfer",
      status: "pending",
      userId: user.id,
      amountMinor: 700_000,
      currency: "NGN",
      description: "Beneficiary transfer pending",
      entries: [
        {
          accountId: salaryLedger.id,
          direction: "debit",
          amountMinor: 700_000,
        },
        {
          accountId: platform.beneficiary_payout.id,
          direction: "credit",
          amountMinor: 700_000,
        },
      ],
    });

    // Failed beneficiary transfer: 300,000 must not count or hold funds.
    const beneficiaryFailedPending = await postLedgerTransaction({
      reference: "dash-ben-failed",
      idempotencyKey: "dash-ben-failed",
      type: "beneficiary_transfer",
      status: "pending",
      userId: user.id,
      amountMinor: 300_000,
      currency: "NGN",
      description: "Beneficiary transfer failed",
      entries: [
        {
          accountId: salaryLedger.id,
          direction: "debit",
          amountMinor: 300_000,
        },
        {
          accountId: platform.beneficiary_payout.id,
          direction: "credit",
          amountMinor: 300_000,
        },
      ],
    });
    const beneficiaryFailed = await transitionLedgerTransaction({
      transactionId: beneficiaryFailedPending.transaction.id,
      to: "failed",
      reason: "provider_failed",
    });

    // Reversed beneficiary transfer: 400,000 must not count.
    const beneficiaryReversed = await postLedgerTransaction({
      reference: "dash-ben-reversed",
      idempotencyKey: "dash-ben-reversed",
      type: "beneficiary_transfer",
      status: "succeeded",
      userId: user.id,
      amountMinor: 400_000,
      currency: "NGN",
      description: "Beneficiary transfer reversed",
      entries: [
        {
          accountId: salaryLedger.id,
          direction: "debit",
          amountMinor: 400_000,
        },
        {
          accountId: platform.beneficiary_payout.id,
          direction: "credit",
          amountMinor: 400_000,
        },
      ],
    });
    const reversal = await reverseLedgerTransaction({
      transactionId: beneficiaryReversed.transaction.id,
    });

    // Active rule makes Run Now eligible with available salary funds.
    await db.insert(schema.splitRules).values({
      userId: user.id,
      name: "Rent rule",
      destinationType: "wallet",
      walletId: walletOne.id,
      method: "fixed",
      value: 1_000_000,
      priority: 1,
      status: "active",
      activatedAt: new Date("2026-12-01T09:00:00.000Z"),
      createdAt: new Date("2026-12-01T09:00:00.000Z"),
      updatedAt: new Date("2026-12-01T09:00:00.000Z"),
    });

    await createSplitExecutionRow({
      userId: user.id,
      trigger: "automatic",
      status: "successful",
      sourceAmountMinor: 5_000_000,
      allocatedWalletMinor: 1_200_000,
      allocatedBeneficiaryMinor: 2_000_000,
      remainderMinor: 1_800_000,
      createdAt: new Date("2026-12-05T09:05:00.000Z"),
    });
    await createSplitExecutionRow({
      userId: user.id,
      trigger: "manual",
      status: "partially_completed",
      sourceAmountMinor: 1_000_000,
      allocatedWalletMinor: 600_000,
      skippedMinor: 400_000,
      pendingMinor: 100_000,
      remainderMinor: 300_000,
      failureReason: "transfer_failed",
      createdAt: new Date("2026-12-06T09:05:00.000Z"),
    });

    // Give deterministic timestamps for recent transaction ordering.
    await db
      .update(schema.ledgerTransactions)
      .set({ createdAt: new Date("2026-12-01T08:00:00.000Z") })
      .where(eq(schema.ledgerTransactions.id, salaryPrior.transaction.id));
    await db
      .update(schema.ledgerTransactions)
      .set({ createdAt: new Date("2026-12-05T09:00:00.000Z") })
      .where(eq(schema.ledgerTransactions.id, salaryCurrent.transaction.id));
    await db
      .update(schema.ledgerTransactions)
      .set({ createdAt: new Date("2026-12-10T09:00:00.000Z") })
      .where(eq(schema.ledgerTransactions.id, pendingIncoming.transaction.id));
    await db
      .update(schema.ledgerTransactions)
      .set({ createdAt: new Date("2026-12-11T09:00:00.000Z") })
      .where(eq(schema.ledgerTransactions.id, walletAllocation.transaction.id));
    await db
      .update(schema.ledgerTransactions)
      .set({ createdAt: new Date("2026-12-12T09:00:00.000Z") })
      .where(eq(schema.ledgerTransactions.id, walletPendingMove.transaction.id));
    await db
      .update(schema.ledgerTransactions)
      .set({ createdAt: new Date("2026-12-13T09:00:00.000Z") })
      .where(eq(schema.ledgerTransactions.id, beneficiarySuccess.transaction.id));
    await db
      .update(schema.ledgerTransactions)
      .set({ createdAt: new Date("2026-12-14T09:00:00.000Z") })
      .where(eq(schema.ledgerTransactions.id, beneficiaryPending.transaction.id));
    await db
      .update(schema.ledgerTransactions)
      .set({ createdAt: new Date("2026-12-15T09:00:00.000Z") })
      .where(eq(schema.ledgerTransactions.id, beneficiaryFailed.transaction.id));
    await db
      .update(schema.ledgerTransactions)
      .set({ createdAt: new Date("2026-12-16T09:00:00.000Z") })
      .where(eq(schema.ledgerTransactions.id, beneficiaryReversed.transaction.id));
    await db
      .update(schema.ledgerTransactions)
      .set({ createdAt: new Date("2026-12-17T09:00:00.000Z") })
      .where(eq(schema.ledgerTransactions.id, reversal.reversal.id));

    const now = new Date("2026-12-22T10:00:00.000Z");
    const metrics = await getDashboardMetrics(user.id, { now });

    expect(metrics.summary).toMatchObject({
      currency: "NGN",
      periodLabel: "December 2026",
      salaryReceivedThisPeriodMinor: 5_000_000,
      totalConfirmedSalaryMinor: 8_000_000,
      hasConfirmedSalary: true,
      totalSuccessfullyAllocatedMinor: 3_200_000,
      totalWalletBalanceMinor: 1_000_000,
      walletCount: 2,
      salaryRemainingMinor: 4_100_000,
      salaryPendingHoldMinor: 700_000,
    });

    expect(metrics.expectedDates).toEqual({
      expectedSalaryDay: 25,
      nextExpectedSalaryDate: "2026-12-25",
      nextExpectedSplitDate: "2026-12-25",
    });

    expect(metrics.wallets).toHaveLength(2);
    const rentWallet = metrics.wallets.find((wallet) => wallet.id === walletOne.id);
    expect(rentWallet).toMatchObject({
      name: "Rent savings",
      categoryLabel: "Rent",
      postedBalanceMinor: 1_200_000,
      pendingHoldMinor: 200_000,
      availableBalanceMinor: 1_000_000,
      targetAmountMinor: 2_000_000,
      targetPercentComplete: 60,
      linkedRuleName: "Rent rule",
    });
    const emergencyWallet = metrics.wallets.find(
      (wallet) => wallet.id === walletTwo.id,
    );
    expect(emergencyWallet).toMatchObject({
      name: "Emergency",
      categoryLabel: "Emergency",
      availableBalanceMinor: 0,
      linkedRuleName: null,
    });

    expect(metrics.splitActivity).toHaveLength(2);
    expect(metrics.splitActivity[0]).toMatchObject({
      trigger: "manual",
      triggerLabel: "Run now",
      status: "partially_completed",
      statusLabel: "Partially completed",
      sourceAmountMinor: 1_000_000,
      totalAllocatedMinor: 600_000,
      remainderMinor: 300_000,
      failureReason: "transfer_failed",
    });
    expect(metrics.splitActivity[1]).toMatchObject({
      trigger: "automatic",
      triggerLabel: "Automatic",
      status: "successful",
      statusLabel: "Completed",
      totalAllocatedMinor: 3_200_000,
    });

    expect(metrics.recentTransactions).toHaveLength(6);
    expect(
      metrics.recentTransactions.map((transaction) => ({
        type: transaction.type,
        status: transaction.status,
      })),
    ).toEqual([
      { type: "reversal", status: "succeeded" },
      { type: "beneficiary_transfer", status: "reversed" },
      { type: "beneficiary_transfer", status: "failed" },
      { type: "beneficiary_transfer", status: "pending" },
      { type: "beneficiary_transfer", status: "succeeded" },
      { type: "wallet_to_salary", status: "pending" },
    ]);
    expect(metrics.recentTransactions[0].typeLabel).toBe("Reversal");
    expect(metrics.recentTransactions[2].statusLabel).toBe("Failed");
    expect(metrics.recentTransactions[4]).toMatchObject({
      typeLabel: "Beneficiary transfer",
      kind: "external",
      statusLabel: "Completed",
    });

    expect(metrics.runNow).toMatchObject({
      eligible: true,
      blockers: [],
      currency: "NGN",
      availableBalanceMinor: 4_100_000,
      totalAllocatedMinor: 1_000_000,
      remainderMinor: 3_100_000,
      allocationCount: 1,
    });
    expect(metrics.prompts).toEqual([]);
  });

  it("reports Run Now blockers for missing rules and missing unallocated funds", async () => {
    const user = await createUser({
      kycStatus: "approved",
      expectedSalaryDay: 1,
    });
    await createWalletRow(user.id, { name: "Savings" });

    const noRules = await getDashboardMetrics(user.id, {
      now: new Date("2026-12-22T10:00:00.000Z"),
    });
    expect(noRules.runNow).toMatchObject({
      eligible: false,
      blockers: ["NO_ACTIVE_RULES", "NO_AVAILABLE_FUNDS"],
      availableBalanceMinor: 0,
    });
    expect(noRules.runNow.message).toBe(
      "Add and activate a split rule to run a manual split.",
    );

    const wallet = await createWalletRow(user.id, { name: "Rent" });
    await db.insert(schema.splitRules).values({
      userId: user.id,
      name: "Rent rule",
      destinationType: "wallet",
      walletId: wallet.id,
      method: "fixed",
      value: 500_000,
      priority: 1,
      status: "active",
      activatedAt: new Date("2026-12-01T09:00:00.000Z"),
      createdAt: new Date("2026-12-01T09:00:00.000Z"),
      updatedAt: new Date("2026-12-01T09:00:00.000Z"),
    });

    const noFunds = await getDashboardMetrics(user.id, {
      now: new Date("2026-12-22T10:00:00.000Z"),
    });
    expect(noFunds.runNow).toMatchObject({
      eligible: false,
      blockers: ["NO_AVAILABLE_FUNDS"],
      availableBalanceMinor: 0,
    });
    expect(noFunds.runNow.message).toBe(
      "There are no available unallocated funds in your salary account.",
    );
    expect(noFunds.prompts.map((prompt) => prompt.key)).toEqual([]);
  });

  it("uses the Africa/Lagos calendar month boundary for salary received", async () => {
    const user = await createUser({
      kycStatus: "approved",
      expectedSalaryDay: null,
    });
    const salaryAccount = await createSalaryAccount(user.id);

    // 22:50 UTC on 31 Dec is 23:50 in Lagos, still December.
    await createSalaryPayment({
      userId: user.id,
      salaryAccountId: salaryAccount.id,
      amountMinor: 1_000_000,
      status: "confirmed",
      confirmedAt: new Date("2026-12-31T22:50:00.000Z"),
    });
    // 23:10 UTC on 31 Dec is 00:10 on 1 Jan in Lagos, so January.
    await createSalaryPayment({
      userId: user.id,
      salaryAccountId: salaryAccount.id,
      amountMinor: 2_000_000,
      status: "confirmed",
      confirmedAt: new Date("2026-12-31T23:10:00.000Z"),
    });
    await createSalaryPayment({
      userId: user.id,
      salaryAccountId: salaryAccount.id,
      amountMinor: 3_000_000,
      status: "confirmed",
      confirmedAt: new Date("2027-01-01T10:00:00.000Z"),
    });

    const metrics = await getDashboardMetrics(user.id, {
      now: new Date("2026-12-31T23:30:00.000Z"),
    });
    expect(metrics.summary).toMatchObject({
      periodLabel: "January 2027",
      salaryReceivedThisPeriodMinor: 5_000_000,
      totalConfirmedSalaryMinor: 6_000_000,
    });
  });
});
