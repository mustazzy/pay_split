import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { GET as previewGET } from "@/app/api/v1/splits/run-now/preview/route";
import { POST as runNowPOST } from "@/app/api/v1/splits/run-now/route";
import * as schema from "@/lib/db/schema";
import { protectBeneficiaryAccountNumber } from "@/lib/beneficiaries/protection";
import { HePaidError } from "@/lib/hepaid/errors";
import {
  setHePaidProvider,
} from "@/lib/hepaid/provider";
import type { HePaidTransaction } from "@/lib/hepaid/transactions";
import {
  ensurePlatformAccounts,
  ensureUserSalaryAccount,
} from "@/lib/ledger/accounts";
import { getAccountBalance } from "@/lib/ledger/balances";
import { postLedgerTransaction } from "@/lib/ledger/posting";
import { recordSalaryCredit } from "@/lib/salary-payments/service";
import {
  executeSplitExecution,
  getSplitExecutionView,
  previewManualSplit,
  runSplitNow,
} from "@/lib/splits/service";
import { reconcileTransfer } from "@/lib/transfers/service";
import { createStubHePaidProvider } from "./stubs/hepaid-provider";
import { apiRequest, registerVerifiedUser } from "./helpers/auth";
import { createTestDb } from "./helpers/db";

const { db, client } = createTestDb();
const EMAIL_PREFIX = "split-execution-test-";
const createdUserIds: string[] = [];

type TestUser = typeof schema.users.$inferSelect;
type TestSalaryAccount = typeof schema.salaryAccounts.$inferSelect;
type TestWallet = typeof schema.wallets.$inferSelect;
type TestBeneficiary = typeof schema.beneficiaries.$inferSelect;
type TestRule = typeof schema.splitRules.$inferSelect;
type KycStatus = (typeof schema.userProfiles.$inferSelect)["kycStatus"];

async function createTestUser(options: { kycStatus?: KycStatus } = {}): Promise<TestUser> {
  const userId = randomUUID();
  const now = new Date();
  const [user] = await db
    .insert(schema.users)
    .values({
      id: userId,
      email: `${EMAIL_PREFIX}${userId}@example.test`,
      firstName: "Split",
      lastName: "Tester",
      name: "Split Tester",
      emailVerified: true,
    })
    .returning();
  createdUserIds.push(userId);
  await db.insert(schema.userProfiles).values({
    userId,
    countryCode: "NG",
    phone: "08012345678",
    phoneE164: "+2348012345678",
    kycStatus: options.kycStatus ?? "approved",
    updatedAt: now,
  });
  return user;
}

async function createSalaryAccount(userId: string): Promise<TestSalaryAccount> {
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
      accountName: "Split Tester",
      status: "active",
      provisionedAt: now,
    })
    .returning();
  return account;
}

function makeSalaryTransaction(
  account: TestSalaryAccount,
  amountMinor: number,
  overrides: Partial<HePaidTransaction> = {},
): HePaidTransaction {
  const now = new Date().toISOString();
  return {
    id: `txn-${randomUUID()}`,
    reference: `va-${randomUUID()}`,
    mode: "Test",
    status: "Succeeded",
    amount: amountMinor,
    currency: "NGN",
    amountPaid: amountMinor,
    amountRefunded: 0,
    fee: 0,
    feeBearer: "Organization",
    amountDue: amountMinor,
    paidAt: now,
    failureReason: null,
    source: "VirtualAccount",
    virtualAccountId: account.providerAccountId,
    walletId: null,
    sender: {
      accountName: "BOLA ADE",
      accountNumber: "0123456789",
      bankCode: "057",
      sessionId: "session-1",
    },
    createdAt: now,
    ...overrides,
  };
}

async function fundSalary(userId: string, amountMinor: number) {
  const platform = await ensurePlatformAccounts();
  const salary = await ensureUserSalaryAccount(userId);
  const reference = `sal:split-execution-test:${randomUUID()}`;
  await postLedgerTransaction({
    reference,
    idempotencyKey: reference,
    type: "salary_received",
    status: "succeeded",
    userId,
    amountMinor,
    currency: "NGN",
    description: "Salary received",
    entries: [
      {
        accountId: platform.platform_cash.id,
        direction: "debit",
        amountMinor,
      },
      {
        accountId: salary.id,
        direction: "credit",
        amountMinor,
      },
    ],
  });
  return salary;
}

async function createWallet(userId: string, name: string): Promise<TestWallet> {
  const [wallet] = await db
    .insert(schema.wallets)
    .values({
      userId,
      name,
      category: "savings",
    })
    .returning();
  return wallet;
}

async function createBeneficiary(
  userId: string,
  name = "Landlord",
): Promise<TestBeneficiary> {
  const protectedAccount = protectBeneficiaryAccountNumber("0123456789");
  const [beneficiary] = await db
    .insert(schema.beneficiaries)
    .values({
      userId,
      name,
      category: "rent",
      bankCode: "058",
      bankName: "Guaranty Trust Bank",
      accountNumberMasked: protectedAccount.accountNumberMasked,
      accountNumberEncrypted: protectedAccount.accountNumberEncrypted,
      accountName: "ADA OBI",
      narration: "Rent payment",
      resolvedAt: new Date(),
    })
    .returning();
  return beneficiary;
}

async function createRule(input: {
  userId: string;
  name: string;
  destinationType: "wallet" | "beneficiary";
  walletId?: string;
  beneficiaryId?: string;
  method?: "fixed" | "percentage";
  value: number;
  priority?: number;
  createdAt?: Date;
}): Promise<TestRule> {
  const now = input.createdAt ?? new Date();
  const [rule] = await db
    .insert(schema.splitRules)
    .values({
      userId: input.userId,
      name: input.name,
      destinationType: input.destinationType,
      walletId: input.walletId ?? null,
      beneficiaryId: input.beneficiaryId ?? null,
      method: input.method ?? "fixed",
      value: input.value,
      priority: input.priority ?? 1,
      status: "active",
      activatedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return rule;
}

async function ledgerEntries(transactionId: string) {
  return db
    .select({
      code: schema.ledgerAccounts.code,
      direction: schema.ledgerEntries.direction,
      amountMinor: schema.ledgerEntries.amountMinor,
    })
    .from(schema.ledgerEntries)
    .innerJoin(
      schema.ledgerAccounts,
      eq(schema.ledgerEntries.accountId, schema.ledgerAccounts.id),
    )
    .where(eq(schema.ledgerEntries.transactionId, transactionId));
}

async function walletBalance(walletId: string) {
  const [account] = await db
    .select()
    .from(schema.ledgerAccounts)
    .where(eq(schema.ledgerAccounts.code, `user_wallet:${walletId}`));
  if (!account) return null;
  return getAccountBalance(account.id);
}

async function cleanupFixtures() {
  await db.delete(schema.jobs);
  await db.delete(schema.webhookEvents);
  await db
    .delete(schema.auditLogs)
    .where(
      sql`${schema.auditLogs.entityType} in ('transfer', 'split_execution')`,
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
        and(
          eq(schema.ledgerAccounts.ownerType, "user"),
          inArray(schema.ledgerAccounts.ownerId, ids),
        ),
      );
    if (walletIds.length > 0) {
      await db
        .delete(schema.ledgerAccounts)
        .where(
          and(
            eq(schema.ledgerAccounts.ownerType, "wallet"),
            inArray(schema.ledgerAccounts.ownerId, walletIds),
          ),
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

beforeEach(async () => {
  await db.delete(schema.jobs);
  await db.delete(schema.webhookEvents);
});

afterEach(async () => {
  await cleanupFixtures();
  createdUserIds.length = 0;
  setHePaidProvider(null);
});

afterAll(async () => {
  await cleanupFixtures();
  await client.end({ timeout: 5 });
});

describe("split execution service", () => {
  it("runs one automatic execution per salary, posts wallet ledger immediately, and never double allocates on retries", async () => {
    const user = await createTestUser();
    const salaryAccount = await createSalaryAccount(user.id);
    const wallet = await createWallet(user.id, "Rent");
    const rule = await createRule({
      userId: user.id,
      name: "Rent rule",
      destinationType: "wallet",
      walletId: wallet.id,
      value: 300_000,
    });

    const transaction = makeSalaryTransaction(salaryAccount, 1_000_000);
    const recorded = await recordSalaryCredit({
      transaction,
      salaryAccount,
    });
    expect(recorded).toMatchObject({
      outcome: "processed",
      status: "confirmed",
      splitExecutionId: expect.any(String),
    });
    const executionId = recorded.splitExecutionId!;

    const execution = await getSplitExecutionView(executionId, {
      userId: user.id,
    });
    expect(execution).toMatchObject({
      userId: user.id,
      salaryPaymentId: recorded.salaryPaymentId,
      trigger: "automatic",
      reference: `split:auto:${recorded.salaryPaymentId}`,
      idempotencyKey: `split:auto:${recorded.salaryPaymentId}`,
      sourceAmountMinor: 1_000_000,
      status: "successful",
      allocatedWalletMinor: 300_000,
      allocatedBeneficiaryMinor: 0,
      skippedMinor: 0,
      pendingMinor: 0,
      remainderMinor: 700_000,
      failureReason: null,
    });
    expect(execution.completedAt).toBeTruthy();
    expect(execution.allocations).toHaveLength(1);
    const allocation = execution.allocations[0];
    expect(allocation).toMatchObject({
      executionId,
      ruleId: rule.id,
      idempotencyRef: `alloc:${executionId}:${rule.id}`,
      ruleName: "Rent rule",
      destinationType: "wallet",
      destinationId: wallet.id,
      destinationName: "Rent",
      method: "fixed",
      value: 300_000,
      priority: 1,
      requestedMinor: 300_000,
      availableBeforeMinor: 1_000_000,
      allocatedMinor: 300_000,
      status: "succeeded",
      skipReason: null,
      reason: null,
    });

    const salaryLedger = await ensureUserSalaryAccount(user.id);
    const salaryBalance = await getAccountBalance(salaryLedger.id);
    expect(salaryBalance).toMatchObject({
      postedBalanceMinor: 700_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 700_000,
    });
    const walletBal = await walletBalance(wallet.id);
    expect(walletBal).toMatchObject({
      postedBalanceMinor: 300_000,
      availableBalanceMinor: 300_000,
    });

    const ledgerRows = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.userId, user.id));
    expect(ledgerRows).toHaveLength(2);
    const allocationLedger = ledgerRows.find(
      (row) => row.reference === `ltx:alloc:${allocation.id}`,
    );
    expect(allocationLedger).toMatchObject({
      type: "wallet_allocation",
      status: "succeeded",
      amountMinor: 300_000,
      splitExecutionId: executionId,
      splitAllocationId: allocation.id,
    });
    expect(await ledgerEntries(allocationLedger!.id)).toEqual(
      expect.arrayContaining([
        {
          code: `user_salary:${user.id}`,
          direction: "debit",
          amountMinor: 300_000,
        },
        {
          code: `user_wallet:${wallet.id}`,
          direction: "credit",
          amountMinor: 300_000,
        },
      ]),
    );

    // Retrying the executor and replaying the same salary credit are no-ops.
    const retried = await executeSplitExecution(executionId);
    expect(retried.id).toBe(executionId);
    expect(retried.allocations).toHaveLength(1);
    const replayed = await recordSalaryCredit({
      transaction,
      salaryAccount,
    });
    expect(replayed.splitExecutionId).toBe(executionId);

    expect(
      await db
        .select()
        .from(schema.splitExecutions)
        .where(eq(schema.splitExecutions.userId, user.id)),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.splitAllocations)
        .where(eq(schema.splitAllocations.executionId, executionId)),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.userId, user.id)),
    ).toHaveLength(2);
    expect(await getAccountBalance(salaryLedger.id)).toMatchObject({
      postedBalanceMinor: 700_000,
      availableBalanceMinor: 700_000,
    });
    expect(await walletBalance(wallet.id)).toMatchObject({
      postedBalanceMinor: 300_000,
      availableBalanceMinor: 300_000,
    });
  });

  it("keeps a beneficiary allocation pending with a hold, then settles to successful", async () => {
    const user = await createTestUser();
    const salaryAccount = await createSalaryAccount(user.id);
    const beneficiary = await createBeneficiary(user.id);
    const rule = await createRule({
      userId: user.id,
      name: "Rent rule",
      destinationType: "beneficiary",
      beneficiaryId: beneficiary.id,
      value: 250_000,
    });
    const stub = createStubHePaidProvider();
    setHePaidProvider(stub.provider);

    const transaction = makeSalaryTransaction(salaryAccount, 1_000_000);
    const recorded = await recordSalaryCredit({
      transaction,
      salaryAccount,
      provider: stub.provider,
    });
    const executionId = recorded.splitExecutionId!;

    let execution = await getSplitExecutionView(executionId);
    expect(execution).toMatchObject({
      trigger: "automatic",
      status: "pending",
      sourceAmountMinor: 1_000_000,
      allocatedWalletMinor: 0,
      allocatedBeneficiaryMinor: 250_000,
      skippedMinor: 0,
      pendingMinor: 250_000,
      remainderMinor: 750_000,
      failureReason: null,
      completedAt: null,
    });
    expect(execution.allocations).toHaveLength(1);
    const allocation = execution.allocations[0];
    expect(allocation).toMatchObject({
      ruleId: rule.id,
      idempotencyRef: `alloc:${executionId}:${rule.id}`,
      destinationType: "beneficiary",
      destinationId: beneficiary.id,
      destinationName: "Landlord",
      allocatedMinor: 250_000,
      status: "processing",
      reason: null,
    });
    expect(allocation.transferId).toBeTruthy();
    expect(allocation.ledgerTransactionId).toBeTruthy();

    const [transfer] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, allocation.transferId!));
    expect(transfer).toMatchObject({
      userId: user.id,
      allocationId: allocation.id,
      beneficiaryId: beneficiary.id,
      provider: "hepaid",
      providerReference: `trf:${allocation.id}`,
      idempotencyKey: `trf:${allocation.id}`,
      amountMinor: 250_000,
      currency: "NGN",
      status: "pending",
      failureReason: null,
    });
    expect(transfer.providerTransferId).toBeTruthy();
    expect(stub.calls.createTransfer).toHaveLength(1);
    expect(stub.calls.createTransfer[0].idempotencyKey).toBe(
      `trf:${allocation.id}`,
    );
    expect(stub.calls.createTransfer[0].input).toMatchObject({
      reference: `trf:${allocation.id}`,
      amount: 250_000,
      currency: "NGN",
      recipient: {
        bankCode: "058",
        accountNumber: "0123456789",
        accountName: "ADA OBI",
      },
      metadata: {
        allocationId: allocation.id,
        transferId: transfer.id,
        beneficiaryId: beneficiary.id,
      },
    });

    const transferLedger = (
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(
          eq(
            schema.ledgerTransactions.reference,
            `ltx:trf:${transfer.id}`,
          ),
        )
    )[0];
    expect(transferLedger).toMatchObject({
      type: "beneficiary_transfer",
      status: "pending",
      amountMinor: 250_000,
      splitExecutionId: executionId,
      splitAllocationId: allocation.id,
      transferId: transfer.id,
    });
    expect(await ledgerEntries(transferLedger.id)).toEqual(
      expect.arrayContaining([
        {
          code: `user_salary:${user.id}`,
          direction: "debit",
          amountMinor: 250_000,
        },
        {
          code: "beneficiary_payout",
          direction: "credit",
          amountMinor: 250_000,
        },
      ]),
    );

    const salaryLedger = await ensureUserSalaryAccount(user.id);
    expect(await getAccountBalance(salaryLedger.id)).toMatchObject({
      postedBalanceMinor: 1_000_000,
      pendingHoldMinor: 250_000,
      availableBalanceMinor: 750_000,
    });

    // Retrying while provider confirmation is pending does not resubmit or duplicate.
    const retried = await executeSplitExecution(executionId, {
      provider: stub.provider,
    });
    expect(retried.allocations).toHaveLength(1);
    expect(stub.calls.createTransfer).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.transfers)
        .where(eq(schema.transfers.userId, user.id)),
    ).toHaveLength(1);

    stub.updateTransfer(transfer.providerReference, {
      status: "Succeeded",
      fee: 0,
      completedAt: "2026-11-01T16:02:10+00:00",
    });
    const reconciled = await reconcileTransfer(transfer.id, {
      provider: stub.provider,
    });
    expect(reconciled.outcome).toBe("updated");
    expect(reconciled.transfer.status).toBe("succeeded");

    execution = await getSplitExecutionView(executionId);
    expect(execution).toMatchObject({
      status: "successful",
      allocatedWalletMinor: 0,
      allocatedBeneficiaryMinor: 250_000,
      pendingMinor: 0,
      remainderMinor: 750_000,
      failureReason: null,
    });
    expect(execution.completedAt).toBeTruthy();
    expect(execution.allocations[0]).toMatchObject({
      status: "succeeded",
      reason: null,
    });
    const [settledLedger] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        eq(
          schema.ledgerTransactions.reference,
          `ltx:trf:${transfer.id}`,
        ),
      );
    expect(settledLedger.status).toBe("succeeded");
    expect(await getAccountBalance(salaryLedger.id)).toMatchObject({
      postedBalanceMinor: 750_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 750_000,
    });
  });

  it("runs manual Run Now on unallocated funds only, creates a separate execution, and is idempotent", async () => {
    const user = await createTestUser();
    const salaryAccount = await createSalaryAccount(user.id);
    const wallet = await createWallet(user.id, "Savings");
    const rule = await createRule({
      userId: user.id,
      name: "Savings rule",
      destinationType: "wallet",
      walletId: wallet.id,
      value: 300_000,
    });

    const recorded = await recordSalaryCredit({
      transaction: makeSalaryTransaction(salaryAccount, 1_000_000),
      salaryAccount,
    });
    const automaticId = recorded.splitExecutionId!;
    expect(await getSplitExecutionView(automaticId)).toMatchObject({
      trigger: "automatic",
      status: "successful",
      allocatedWalletMinor: 300_000,
      remainderMinor: 700_000,
    });

    const preview = await previewManualSplit(user.id);
    expect(preview).toMatchObject({
      canRun: true,
      requiresConfirmation: true,
      blockers: [],
      message: null,
      currency: "NGN",
      baseAmountMinor: 700_000,
      poolMinor: 700_000,
      availableBalanceMinor: 700_000,
      totalRequestedMinor: 300_000,
      totalAllocatedMinor: 300_000,
      allocatedWalletMinor: 300_000,
      allocatedBeneficiaryMinor: 0,
      skippedMinor: 0,
      remainderMinor: 400_000,
    });
    expect(preview.reviewToken).toEqual(expect.any(String));
    expect(preview.allocations).toEqual([
      expect.objectContaining({
        ruleId: rule.id,
        requestedMinor: 300_000,
        availableBeforeMinor: 700_000,
        allocatedMinor: 300_000,
        status: "planned",
        skipReason: null,
      }),
    ]);

    await expect(
      runSplitNow({
        userId: user.id,
        idempotencyKey: "manual-key-1",
        confirm: true,
        reviewToken: preview.reviewToken!,
        expectedPoolMinor: 700_001,
        expectedTotalAllocatedMinor: 300_000,
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: "SPLIT_REVIEW_STALE",
    });

    const result = await runSplitNow({
      userId: user.id,
      idempotencyKey: "manual-key-1",
      confirm: true,
      reviewToken: preview.reviewToken!,
      expectedPoolMinor: 700_000,
      expectedTotalAllocatedMinor: 300_000,
    });
    expect(result.created).toBe(true);
    expect(result.execution).toMatchObject({
      userId: user.id,
      salaryPaymentId: null,
      trigger: "manual",
      reference: `split:manual:${result.execution.id}`,
      idempotencyKey: `manual:${user.id}:manual-key-1`,
      currency: "NGN",
      sourceAmountMinor: 700_000,
      status: "successful",
      allocatedWalletMinor: 300_000,
      allocatedBeneficiaryMinor: 0,
      skippedMinor: 0,
      pendingMinor: 0,
      remainderMinor: 400_000,
    });
    expect(result.execution.id).not.toBe(automaticId);
    expect(result.execution.allocations).toHaveLength(1);
    const manualAllocation = result.execution.allocations[0];
    expect(manualAllocation).toMatchObject({
      executionId: result.execution.id,
      ruleId: rule.id,
      idempotencyRef: `alloc:${result.execution.id}:${rule.id}`,
      allocatedMinor: 300_000,
      status: "succeeded",
    });

    const salaryLedger = await ensureUserSalaryAccount(user.id);
    expect(await getAccountBalance(salaryLedger.id)).toMatchObject({
      postedBalanceMinor: 400_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 400_000,
    });
    expect(await walletBalance(wallet.id)).toMatchObject({
      postedBalanceMinor: 600_000,
      availableBalanceMinor: 600_000,
    });

    const executions = await db
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.userId, user.id));
    expect(executions).toHaveLength(2);
    expect(
      executions.find((execution) => execution.id === automaticId),
    ).toMatchObject({
      sourceAmountMinor: 1_000_000,
      allocatedWalletMinor: 300_000,
      remainderMinor: 700_000,
      status: "successful",
    });

    // Same Idempotency-Key replays the stored execution without allocating again.
    const replay = await runSplitNow({
      userId: user.id,
      idempotencyKey: "manual-key-1",
      confirm: true,
      reviewToken: preview.reviewToken!,
      expectedPoolMinor: 700_000,
      expectedTotalAllocatedMinor: 300_000,
    });
    expect(replay.created).toBe(false);
    expect(replay.execution.id).toBe(result.execution.id);
    await expect(
      runSplitNow({
        userId: user.id,
        idempotencyKey: "manual-key-1",
        confirm: true,
        reviewToken: preview.reviewToken!,
        expectedPoolMinor: 600_000,
        expectedTotalAllocatedMinor: 300_000,
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_CONFLICT",
    });

    expect(
      await db
        .select()
        .from(schema.splitAllocations)
        .where(eq(schema.splitAllocations.executionId, result.execution.id)),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.userId, user.id)),
    ).toHaveLength(3);
    expect(await getAccountBalance(salaryLedger.id)).toMatchObject({
      postedBalanceMinor: 400_000,
      availableBalanceMinor: 400_000,
    });
    expect(await walletBalance(wallet.id)).toMatchObject({
      postedBalanceMinor: 600_000,
      availableBalanceMinor: 600_000,
    });
  });

  it("marks a split partially completed when a wallet succeeds and a beneficiary transfer fails", async () => {
    const user = await createTestUser();
    const salaryAccount = await createSalaryAccount(user.id);
    const wallet = await createWallet(user.id, "Savings");
    const beneficiary = await createBeneficiary(user.id);
    await createRule({
      userId: user.id,
      name: "Savings rule",
      destinationType: "wallet",
      walletId: wallet.id,
      value: 200_000,
      priority: 1,
    });
    await createRule({
      userId: user.id,
      name: "Rent rule",
      destinationType: "beneficiary",
      beneficiaryId: beneficiary.id,
      value: 300_000,
      priority: 2,
    });
    const stub = createStubHePaidProvider({
      createTransfer: async () => {
        throw new HePaidError("rejected", "Bank rejected the transfer.", {
          status: 422,
        });
      },
    });
    setHePaidProvider(stub.provider);

    const recorded = await recordSalaryCredit({
      transaction: makeSalaryTransaction(salaryAccount, 1_000_000),
      salaryAccount,
      provider: stub.provider,
    });
    const executionId = recorded.splitExecutionId!;

    const execution = await getSplitExecutionView(executionId);
    expect(execution).toMatchObject({
      status: "partially_completed",
      sourceAmountMinor: 1_000_000,
      allocatedWalletMinor: 200_000,
      allocatedBeneficiaryMinor: 0,
      skippedMinor: 0,
      pendingMinor: 0,
      remainderMinor: 800_000,
      failureReason: "allocations_incomplete",
    });
    expect(execution.completedAt).toBeTruthy();
    expect(execution.allocations).toHaveLength(2);
    const walletAllocation = execution.allocations.find(
      (allocation) => allocation.destinationType === "wallet",
    )!;
    const beneficiaryAllocation = execution.allocations.find(
      (allocation) => allocation.destinationType === "beneficiary",
    )!;
    expect(walletAllocation).toMatchObject({
      status: "succeeded",
      allocatedMinor: 200_000,
      reason: null,
    });
    expect(beneficiaryAllocation).toMatchObject({
      status: "failed",
      requestedMinor: 300_000,
      allocatedMinor: 300_000,
      reason: "rejected",
      skipReason: null,
    });
    expect(beneficiaryAllocation.transferId).toBeTruthy();

    const [transfer] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, beneficiaryAllocation.transferId!));
    expect(transfer).toMatchObject({
      status: "failed",
      failureReason: "rejected",
      providerReference: `trf:${beneficiaryAllocation.id}`,
      idempotencyKey: `trf:${beneficiaryAllocation.id}`,
      amountMinor: 300_000,
    });
    expect(stub.calls.createTransfer).toHaveLength(1);
    expect(stub.calls.createTransfer[0].idempotencyKey).toBe(
      `trf:${beneficiaryAllocation.id}`,
    );

    const salaryLedger = await ensureUserSalaryAccount(user.id);
    expect(await getAccountBalance(salaryLedger.id)).toMatchObject({
      postedBalanceMinor: 800_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 800_000,
    });
    expect(await walletBalance(wallet.id)).toMatchObject({
      postedBalanceMinor: 200_000,
      availableBalanceMinor: 200_000,
    });

    // Failed allocations are terminal; retrying does not submit again.
    await executeSplitExecution(executionId, { provider: stub.provider });
    expect(stub.calls.createTransfer).toHaveLength(1);
  });

  it("skips an unaffordable rule, completes the affordable one, and leaves the remainder in salary", async () => {
    const user = await createTestUser();
    const salaryAccount = await createSalaryAccount(user.id);
    const firstWallet = await createWallet(user.id, "First");
    const secondWallet = await createWallet(user.id, "Second");
    await createRule({
      userId: user.id,
      name: "First rule",
      destinationType: "wallet",
      walletId: firstWallet.id,
      value: 200_000,
      priority: 1,
    });
    await createRule({
      userId: user.id,
      name: "Second rule",
      destinationType: "wallet",
      walletId: secondWallet.id,
      value: 100_000,
      priority: 2,
    });

    const recorded = await recordSalaryCredit({
      transaction: makeSalaryTransaction(salaryAccount, 250_000),
      salaryAccount,
    });
    const execution = await getSplitExecutionView(recorded.splitExecutionId!);
    expect(execution).toMatchObject({
      status: "partially_completed",
      sourceAmountMinor: 250_000,
      allocatedWalletMinor: 200_000,
      allocatedBeneficiaryMinor: 0,
      skippedMinor: 100_000,
      pendingMinor: 0,
      remainderMinor: 50_000,
      failureReason: "allocations_incomplete",
    });
    expect(execution.allocations).toHaveLength(2);
    expect(execution.allocations[0]).toMatchObject({
      ruleName: "First rule",
      status: "succeeded",
      requestedMinor: 200_000,
      availableBeforeMinor: 250_000,
      allocatedMinor: 200_000,
      skipReason: null,
    });
    expect(execution.allocations[1]).toMatchObject({
      ruleName: "Second rule",
      status: "skipped",
      requestedMinor: 100_000,
      availableBeforeMinor: 50_000,
      allocatedMinor: 0,
      skipReason: "insufficient_funds",
    });

    const salaryLedger = await ensureUserSalaryAccount(user.id);
    expect(await getAccountBalance(salaryLedger.id)).toMatchObject({
      postedBalanceMinor: 50_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 50_000,
    });
    expect(await walletBalance(firstWallet.id)).toMatchObject({
      postedBalanceMinor: 200_000,
    });
    expect(await walletBalance(secondWallet.id)).toBeNull();
  });

  it("marks an execution failed when every rule is skipped", async () => {
    const user = await createTestUser();
    const salaryAccount = await createSalaryAccount(user.id);
    const wallet = await createWallet(user.id, "Emergency");
    await createRule({
      userId: user.id,
      name: "Emergency rule",
      destinationType: "wallet",
      walletId: wallet.id,
      value: 200_000,
    });

    const recorded = await recordSalaryCredit({
      transaction: makeSalaryTransaction(salaryAccount, 100_000),
      salaryAccount,
    });
    const execution = await getSplitExecutionView(recorded.splitExecutionId!);
    expect(execution).toMatchObject({
      status: "failed",
      sourceAmountMinor: 100_000,
      allocatedWalletMinor: 0,
      allocatedBeneficiaryMinor: 0,
      skippedMinor: 200_000,
      pendingMinor: 0,
      remainderMinor: 100_000,
      failureReason: "allocations_failed",
    });
    expect(execution.completedAt).toBeTruthy();
    expect(execution.allocations).toEqual([
      expect.objectContaining({
        status: "skipped",
        requestedMinor: 200_000,
        availableBeforeMinor: 100_000,
        allocatedMinor: 0,
        skipReason: "insufficient_funds",
      }),
    ]);

    const salaryLedger = await ensureUserSalaryAccount(user.id);
    expect(await getAccountBalance(salaryLedger.id)).toMatchObject({
      postedBalanceMinor: 100_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 100_000,
    });
    expect(await walletBalance(wallet.id)).toBeNull();
    expect(
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(
          and(
            eq(schema.ledgerTransactions.userId, user.id),
            eq(schema.ledgerTransactions.type, "wallet_allocation"),
          ),
        ),
    ).toHaveLength(0);
  });

  it("rejects manual Run Now without active rules or available funds and validates confirmation", async () => {
    const user = await createTestUser();
    const noRulesPreview = await previewManualSplit(user.id);
    expect(noRulesPreview).toMatchObject({
      canRun: false,
      blockers: ["NO_ACTIVE_RULES", "NO_AVAILABLE_FUNDS"],
      reviewToken: null,
      poolMinor: 0,
      totalAllocatedMinor: 0,
    });
    await expect(
      runSplitNow({
        userId: user.id,
        idempotencyKey: "no-rules-key",
        confirm: true,
        reviewToken: "stale",
        expectedPoolMinor: 0,
        expectedTotalAllocatedMinor: 0,
      }),
    ).rejects.toMatchObject({ status: 409, code: "NO_ACTIVE_RULES" });

    const wallet = await createWallet(user.id, "Savings");
    await createRule({
      userId: user.id,
      name: "Savings rule",
      destinationType: "wallet",
      walletId: wallet.id,
      value: 100_000,
    });
    const noFundsPreview = await previewManualSplit(user.id);
    expect(noFundsPreview).toMatchObject({
      canRun: false,
      blockers: ["NO_AVAILABLE_FUNDS"],
      reviewToken: null,
      poolMinor: 0,
    });
    await expect(
      runSplitNow({
        userId: user.id,
        idempotencyKey: "no-funds-key",
        confirm: true,
        reviewToken: "stale",
        expectedPoolMinor: 0,
        expectedTotalAllocatedMinor: 0,
      }),
    ).rejects.toMatchObject({ status: 409, code: "NO_AVAILABLE_FUNDS" });

    await fundSalary(user.id, 500_000);
    await expect(
      runSplitNow({
        userId: user.id,
        idempotencyKey: "",
        confirm: true,
        reviewToken: "token",
        expectedPoolMinor: 500_000,
        expectedTotalAllocatedMinor: 100_000,
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: "IDEMPOTENCY_KEY_REQUIRED",
    });
    await expect(
      runSplitNow({
        userId: user.id,
        idempotencyKey: "bad-key",
        confirm: false as unknown as true,
        reviewToken: "token",
        expectedPoolMinor: 500_000,
        expectedTotalAllocatedMinor: 100_000,
      }),
    ).rejects.toMatchObject({ status: 400, code: "VALIDATION_ERROR" });
  });

  it("rejects a concurrent Run Now while another split run holds the user lock", async () => {
    const user = await createTestUser();
    await fundSalary(user.id, 500_000);
    const wallet = await createWallet(user.id, "Savings");
    await createRule({
      userId: user.id,
      name: "Savings rule",
      destinationType: "wallet",
      walletId: wallet.id,
      value: 100_000,
    });
    const preview = await previewManualSplit(user.id);
    expect(preview.canRun).toBe(true);

    const lock = createTestDb();
    await lock.db.execute(
      sql`select pg_advisory_lock(7146, hashtext(${user.id})::int)`,
    );
    try {
      await expect(
        runSplitNow({
          userId: user.id,
          idempotencyKey: "locked-key",
          confirm: true,
          reviewToken: preview.reviewToken!,
          expectedPoolMinor: 500_000,
          expectedTotalAllocatedMinor: 100_000,
        }),
      ).rejects.toMatchObject({
        status: 409,
        code: "SPLIT_RUN_IN_PROGRESS",
      });
      expect(
        await db
          .select()
          .from(schema.splitExecutions)
          .where(eq(schema.splitExecutions.userId, user.id)),
      ).toHaveLength(0);
    } finally {
      await lock.db.execute(
        sql`select pg_advisory_unlock(7146, hashtext(${user.id})::int)`,
      );
      await lock.client.end({ timeout: 5 });
    }

    const result = await runSplitNow({
      userId: user.id,
      idempotencyKey: "locked-key",
      confirm: true,
      reviewToken: preview.reviewToken!,
      expectedPoolMinor: 500_000,
      expectedTotalAllocatedMinor: 100_000,
    });
    expect(result.created).toBe(true);
    expect(result.execution).toMatchObject({
      trigger: "manual",
      status: "successful",
      sourceAmountMinor: 500_000,
      allocatedWalletMinor: 100_000,
      remainderMinor: 400_000,
    });
  });

  it("exposes Run Now preview and confirmation APIs with KYC, stale-review and idempotency guards", async () => {
    const registered = await registerVerifiedUser(db, {
      firstName: "Api",
      lastName: "Splitter",
    });
    createdUserIds.push(registered.user.id);
    const userId = registered.user.id;
    const now = new Date();
    await db.insert(schema.userProfiles).values({
      userId,
      countryCode: "NG",
      phone: "08012345678",
      phoneE164: "+2348012345678",
      kycStatus: "pending_review",
      updatedAt: now,
    });
    await fundSalary(userId, 500_000);
    const wallet = await createWallet(userId, "Savings");
    await createRule({
      userId,
      name: "Savings rule",
      destinationType: "wallet",
      walletId: wallet.id,
      value: 100_000,
    });

    const anonymous = await previewGET(
      apiRequest("/api/v1/splits/run-now/preview"),
    );
    expect(anonymous.status).toBe(401);

    const pendingPreviewRes = await previewGET(
      apiRequest("/api/v1/splits/run-now/preview", {
        cookies: registered.cookie,
      }),
    );
    expect(pendingPreviewRes.status).toBe(200);
    const pendingPreview = (await pendingPreviewRes.json()).data.preview;
    const pendingRunRes = await runNowPOST(
      apiRequest("/api/v1/splits/run-now", {
        method: "POST",
        cookies: registered.cookie,
        headers: { "Idempotency-Key": "pending-kyc-key" },
        body: {
          confirm: true,
          reviewToken: pendingPreview.reviewToken,
          expectedPoolMinor: pendingPreview.poolMinor,
          expectedTotalAllocatedMinor: pendingPreview.totalAllocatedMinor,
        },
      }),
    );
    expect(pendingRunRes.status).toBe(403);
    expect(await pendingRunRes.json()).toMatchObject({
      error: { code: "KYC_NOT_APPROVED" },
    });

    await db
      .update(schema.userProfiles)
      .set({ kycStatus: "approved", updatedAt: new Date() })
      .where(eq(schema.userProfiles.userId, userId));

    const firstPreviewRes = await previewGET(
      apiRequest("/api/v1/splits/run-now/preview", {
        cookies: registered.cookie,
      }),
    );
    expect(firstPreviewRes.status).toBe(200);
    const firstPreview = (await firstPreviewRes.json()).data.preview;
    expect(firstPreview).toMatchObject({
      canRun: true,
      poolMinor: 500_000,
      totalAllocatedMinor: 100_000,
    });

    // Funds change after preview -> confirmation must be rejected as stale.
    await fundSalary(userId, 50_000);
    const staleRes = await runNowPOST(
      apiRequest("/api/v1/splits/run-now", {
        method: "POST",
        cookies: registered.cookie,
        headers: { "Idempotency-Key": "stale-key" },
        body: {
          confirm: true,
          reviewToken: firstPreview.reviewToken,
          expectedPoolMinor: firstPreview.poolMinor,
          expectedTotalAllocatedMinor: firstPreview.totalAllocatedMinor,
        },
      }),
    );
    expect(staleRes.status).toBe(409);
    expect(await staleRes.json()).toMatchObject({
      error: { code: "SPLIT_REVIEW_STALE" },
    });

    const freshPreviewRes = await previewGET(
      apiRequest("/api/v1/splits/run-now/preview", {
        cookies: registered.cookie,
      }),
    );
    const freshPreview = (await freshPreviewRes.json()).data.preview;
    expect(freshPreview.poolMinor).toBe(550_000);

    const missingKeyRes = await runNowPOST(
      apiRequest("/api/v1/splits/run-now", {
        method: "POST",
        cookies: registered.cookie,
        body: {
          confirm: true,
          reviewToken: freshPreview.reviewToken,
          expectedPoolMinor: freshPreview.poolMinor,
          expectedTotalAllocatedMinor: freshPreview.totalAllocatedMinor,
        },
      }),
    );
    expect(missingKeyRes.status).toBe(400);
    expect(await missingKeyRes.json()).toMatchObject({
      error: { code: "IDEMPOTENCY_KEY_REQUIRED" },
    });

    const invalidBodyRes = await runNowPOST(
      apiRequest("/api/v1/splits/run-now", {
        method: "POST",
        cookies: registered.cookie,
        headers: { "Idempotency-Key": "invalid-body-key" },
        body: {
          confirm: false,
          reviewToken: freshPreview.reviewToken,
          expectedPoolMinor: freshPreview.poolMinor,
          expectedTotalAllocatedMinor: freshPreview.totalAllocatedMinor,
        },
      }),
    );
    expect(invalidBodyRes.status).toBe(400);
    expect(await invalidBodyRes.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });

    const runRes = await runNowPOST(
      apiRequest("/api/v1/splits/run-now", {
        method: "POST",
        cookies: registered.cookie,
        headers: { "Idempotency-Key": "api-key-1" },
        body: {
          confirm: true,
          reviewToken: freshPreview.reviewToken,
          expectedPoolMinor: freshPreview.poolMinor,
          expectedTotalAllocatedMinor: freshPreview.totalAllocatedMinor,
        },
      }),
    );
    expect(runRes.status).toBe(201);
    const runBody = await runRes.json();
    expect(runBody.data.execution).toMatchObject({
      userId,
      trigger: "manual",
      salaryPaymentId: null,
      sourceAmountMinor: 550_000,
      status: "successful",
      allocatedWalletMinor: 100_000,
      remainderMinor: 450_000,
    });

    const replayRes = await runNowPOST(
      apiRequest("/api/v1/splits/run-now", {
        method: "POST",
        cookies: registered.cookie,
        headers: { "Idempotency-Key": "api-key-1" },
        body: {
          confirm: true,
          reviewToken: freshPreview.reviewToken,
          expectedPoolMinor: freshPreview.poolMinor,
          expectedTotalAllocatedMinor: freshPreview.totalAllocatedMinor,
        },
      }),
    );
    expect(replayRes.status).toBe(200);
    expect((await replayRes.json()).data.execution.id).toBe(
      runBody.data.execution.id,
    );
  });
});
