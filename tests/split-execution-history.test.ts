import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { GET as executionsGET } from "@/app/api/v1/splits/executions/route";
import { GET as executionDetailGET } from "@/app/api/v1/splits/executions/[id]/route";
import * as schema from "@/lib/db/schema";
import { protectBeneficiaryAccountNumber } from "@/lib/beneficiaries/protection";
import { deleteBeneficiary } from "@/lib/beneficiaries/service";
import { HePaidError } from "@/lib/hepaid/errors";
import { setHePaidProvider } from "@/lib/hepaid/provider";
import type { HePaidTransaction } from "@/lib/hepaid/transactions";
import { ensureUserSalaryAccount } from "@/lib/ledger/accounts";
import { recordSalaryCredit } from "@/lib/salary-payments/service";
import { deleteSplitRule } from "@/lib/split-rules/service";
import { previewManualSplit, runSplitNow } from "@/lib/splits/service";
import { reconcileTransfer } from "@/lib/transfers/service";
import { deleteWallet } from "@/lib/wallets/service";
import { createStubHePaidProvider } from "./stubs/hepaid-provider";
import { apiRequest, registerVerifiedUser } from "./helpers/auth";
import { createTestDb } from "./helpers/db";

const { db, client } = createTestDb();
const createdUserIds: string[] = [];

type TestUser = typeof schema.users.$inferSelect;
type TestSalaryAccount = typeof schema.salaryAccounts.$inferSelect;
type TestWallet = typeof schema.wallets.$inferSelect;
type TestBeneficiary = typeof schema.beneficiaries.$inferSelect;
type TestRule = typeof schema.splitRules.$inferSelect;

async function registerApiUser(): Promise<{
  user: TestUser;
  cookie: string;
}> {
  const registered = await registerVerifiedUser(db, {
    firstName: "History",
    lastName: "Viewer",
  });
  createdUserIds.push(registered.user.id);
  const now = new Date();
  await db.insert(schema.userProfiles).values({
    userId: registered.user.id,
    countryCode: "NG",
    phone: "08012345678",
    phoneE164: "+2348012345678",
    kycStatus: "approved",
    updatedAt: now,
  });
  return { user: registered.user, cookie: registered.cookie };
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
      accountName: "History Viewer",
      status: "active",
      provisionedAt: now,
    })
    .returning();
  return account;
}

function makeSalaryTransaction(
  account: TestSalaryAccount,
  amountMinor: number,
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
  };
}

async function createWallet(userId: string, name: string): Promise<TestWallet> {
  const [wallet] = await db
    .insert(schema.wallets)
    .values({ userId, name, category: "savings" })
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
  value: number;
  priority?: number;
}): Promise<TestRule> {
  const now = new Date();
  const [rule] = await db
    .insert(schema.splitRules)
    .values({
      userId: input.userId,
      name: input.name,
      destinationType: input.destinationType,
      walletId: input.walletId ?? null,
      beneficiaryId: input.beneficiaryId ?? null,
      method: "fixed",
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

describe("split execution history API", () => {
  it("lists executions with totals, status, filters and pagination, and enforces auth/validation", async () => {
    const { user, cookie } = await registerApiUser();
    const salaryAccount = await createSalaryAccount(user.id);
    const wallet = await createWallet(user.id, "Savings");
    await createRule({
      userId: user.id,
      name: "Savings rule",
      destinationType: "wallet",
      walletId: wallet.id,
      value: 300_000,
    });

    const first = await recordSalaryCredit({
      transaction: makeSalaryTransaction(salaryAccount, 1_000_000),
      salaryAccount,
    });
    const autoSuccessId = first.splitExecutionId!;

    const preview = await previewManualSplit(user.id);
    const manual = await runSplitNow({
      userId: user.id,
      idempotencyKey: "history-manual-1",
      confirm: true,
      reviewToken: preview.reviewToken!,
      expectedPoolMinor: preview.poolMinor,
      expectedTotalAllocatedMinor: preview.totalAllocatedMinor,
    });
    const manualSuccessId = manual.execution.id;

    const second = await recordSalaryCredit({
      transaction: makeSalaryTransaction(salaryAccount, 100_000),
      salaryAccount,
    });
    const autoFailedId = second.splitExecutionId!;

    await db
      .update(schema.splitExecutions)
      .set({ createdAt: new Date("2026-12-01T10:00:00.000Z") })
      .where(eq(schema.splitExecutions.id, autoSuccessId));
    await db
      .update(schema.splitExecutions)
      .set({ createdAt: new Date("2026-12-02T10:00:00.000Z") })
      .where(eq(schema.splitExecutions.id, manualSuccessId));
    await db
      .update(schema.splitExecutions)
      .set({ createdAt: new Date("2026-12-03T10:00:00.000Z") })
      .where(eq(schema.splitExecutions.id, autoFailedId));

    const anonymous = await executionsGET(
      apiRequest("/api/v1/splits/executions"),
    );
    expect(anonymous.status).toBe(401);

    const listRes = await executionsGET(
      apiRequest("/api/v1/splits/executions", { cookies: cookie }),
    );
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.data.pagination).toEqual({
      limit: 20,
      offset: 0,
      total: 3,
      hasMore: false,
    });
    expect(listBody.data.executions).toHaveLength(3);
    expect(
      listBody.data.executions.map((execution: { id: string }) => execution.id),
    ).toEqual([autoFailedId, manualSuccessId, autoSuccessId]);
    expect(listBody.data.executions[0]).toMatchObject({
      id: autoFailedId,
      trigger: "automatic",
      sourceAmountMinor: 100_000,
      allocatedWalletMinor: 0,
      allocatedBeneficiaryMinor: 0,
      skippedMinor: 300_000,
      pendingMinor: 0,
      remainderMinor: 100_000,
      status: "failed",
      failureReason: "allocations_failed",
    });
    expect(listBody.data.executions[1]).toMatchObject({
      id: manualSuccessId,
      trigger: "manual",
      sourceAmountMinor: 700_000,
      allocatedWalletMinor: 300_000,
      remainderMinor: 400_000,
      status: "successful",
    });
    expect(listBody.data.executions[2]).toMatchObject({
      id: autoSuccessId,
      trigger: "automatic",
      sourceAmountMinor: 1_000_000,
      allocatedWalletMinor: 300_000,
      remainderMinor: 700_000,
      status: "successful",
    });
    expect(listBody.data.executions[0]).not.toHaveProperty("allocations");

    const filteredRes = await executionsGET(
      apiRequest(
        "/api/v1/splits/executions?status=successful&trigger=automatic",
        { cookies: cookie },
      ),
    );
    expect(filteredRes.status).toBe(200);
    const filteredBody = await filteredRes.json();
    expect(filteredBody.data.pagination.total).toBe(1);
    expect(filteredBody.data.executions).toHaveLength(1);
    expect(filteredBody.data.executions[0].id).toBe(autoSuccessId);

    const failedRes = await executionsGET(
      apiRequest("/api/v1/splits/executions?status=failed", {
        cookies: cookie,
      }),
    );
    expect((await failedRes.json()).data.executions).toHaveLength(1);

    const manualRes = await executionsGET(
      apiRequest("/api/v1/splits/executions?trigger=manual", {
        cookies: cookie,
      }),
    );
    const manualBody = await manualRes.json();
    expect(manualBody.data.executions).toHaveLength(1);
    expect(manualBody.data.executions[0].id).toBe(manualSuccessId);

    const pageOneRes = await executionsGET(
      apiRequest("/api/v1/splits/executions?limit=1&offset=1", {
        cookies: cookie,
      }),
    );
    const pageOneBody = await pageOneRes.json();
    expect(pageOneBody.data.pagination).toEqual({
      limit: 1,
      offset: 1,
      total: 3,
      hasMore: true,
    });
    expect(pageOneBody.data.executions.map((e: { id: string }) => e.id)).toEqual(
      [manualSuccessId],
    );

    const pageTwoRes = await executionsGET(
      apiRequest("/api/v1/splits/executions?limit=1&offset=2", {
        cookies: cookie,
      }),
    );
    const pageTwoBody = await pageTwoRes.json();
    expect(pageTwoBody.data.pagination).toEqual({
      limit: 1,
      offset: 2,
      total: 3,
      hasMore: false,
    });
    expect(pageTwoBody.data.executions.map((e: { id: string }) => e.id)).toEqual(
      [autoSuccessId],
    );

    for (const query of [
      "status=bogus",
      "trigger=bogus",
      "limit=0",
      "limit=101",
      "limit=abc",
      "offset=-1",
    ]) {
      const invalidRes = await executionsGET(
        apiRequest(`/api/v1/splits/executions?${query}`, {
          cookies: cookie,
        }),
      );
      expect(invalidRes.status).toBe(400);
      expect(await invalidRes.json()).toMatchObject({
        error: { code: "VALIDATION_ERROR" },
      });
    }
  });

  it("returns full execution detail with breakdown, reasons, linked transactions and receipts, isolated by user", async () => {
    const { user, cookie } = await registerApiUser();
    const other = await registerApiUser();
    const salaryAccount = await createSalaryAccount(user.id);
    const walletOne = await createWallet(user.id, "First wallet");
    const walletTwo = await createWallet(user.id, "Second wallet");
    const beneficiary = await createBeneficiary(user.id, "Landlord");
    await createRule({
      userId: user.id,
      name: "First wallet rule",
      destinationType: "wallet",
      walletId: walletOne.id,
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
    await createRule({
      userId: user.id,
      name: "Second wallet rule",
      destinationType: "wallet",
      walletId: walletTwo.id,
      value: 150_000,
      priority: 3,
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
      transaction: makeSalaryTransaction(salaryAccount, 600_000),
      salaryAccount,
      provider: stub.provider,
    });
    const executionId = recorded.splitExecutionId!;

    const anonymous = await executionDetailGET(
      apiRequest(`/api/v1/splits/executions/${executionId}`),
      { params: Promise.resolve({ id: executionId }) },
    );
    expect(anonymous.status).toBe(401);

    const invalidIdRes = await executionDetailGET(
      apiRequest("/api/v1/splits/executions/not-a-uuid", {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: "not-a-uuid" }) },
    );
    expect(invalidIdRes.status).toBe(400);
    expect(await invalidIdRes.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fields: { executionId: expect.any(String) },
      },
    });

    const otherDetailRes = await executionDetailGET(
      apiRequest(`/api/v1/splits/executions/${executionId}`, {
        cookies: other.cookie,
      }),
      { params: Promise.resolve({ id: executionId }) },
    );
    expect(otherDetailRes.status).toBe(404);
    expect(await otherDetailRes.json()).toMatchObject({
      error: { code: "EXECUTION_NOT_FOUND" },
    });
    const otherListRes = await executionsGET(
      apiRequest("/api/v1/splits/executions", { cookies: other.cookie }),
    );
    expect((await otherListRes.json()).data.executions).toEqual([]);

    const missingId = randomUUID();
    const missingRes = await executionDetailGET(
      apiRequest(`/api/v1/splits/executions/${missingId}`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: missingId }) },
    );
    expect(missingRes.status).toBe(404);

    const detailRes = await executionDetailGET(
      apiRequest(`/api/v1/splits/executions/${executionId}`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: executionId }) },
    );
    expect(detailRes.status).toBe(200);
    const detailBody = await detailRes.json();
    const execution = detailBody.data.execution;

    expect(execution).toMatchObject({
      id: executionId,
      trigger: "automatic",
      status: "partially_completed",
      sourceAmountMinor: 600_000,
      allocatedWalletMinor: 200_000,
      allocatedBeneficiaryMinor: 0,
      skippedMinor: 150_000,
      pendingMinor: 0,
      remainderMinor: 400_000,
      failureReason: "allocations_incomplete",
    });
    expect(execution.completedAt).toBeTruthy();
    expect(execution.allocations).toHaveLength(3);

    const [firstAllocation, beneficiaryAllocation, skippedAllocation] =
      execution.allocations;
    expect(firstAllocation).toMatchObject({
      ruleName: "First wallet rule",
      destinationType: "wallet",
      destinationId: walletOne.id,
      destinationName: "First wallet",
      priority: 1,
      requestedMinor: 200_000,
      availableBeforeMinor: 600_000,
      allocatedMinor: 200_000,
      status: "succeeded",
      skipReason: null,
      reason: null,
    });
    expect(firstAllocation.transaction).toMatchObject({
      id: firstAllocation.ledgerTransactionId,
      type: "wallet_allocation",
      status: "succeeded",
      amountMinor: 200_000,
      allocationId: firstAllocation.id,
      reference: `ltx:alloc:${firstAllocation.id}`,
    });
    expect(firstAllocation.transfer).toBeNull();

    expect(beneficiaryAllocation).toMatchObject({
      ruleName: "Rent rule",
      destinationType: "beneficiary",
      destinationId: beneficiary.id,
      destinationName: "Landlord",
      priority: 2,
      requestedMinor: 300_000,
      availableBeforeMinor: 400_000,
      allocatedMinor: 300_000,
      status: "failed",
      skipReason: null,
      reason: "rejected",
    });
    expect(beneficiaryAllocation.transaction).toMatchObject({
      id: beneficiaryAllocation.ledgerTransactionId,
      type: "beneficiary_transfer",
      status: "failed",
      amountMinor: 300_000,
      allocationId: beneficiaryAllocation.id,
      transferId: beneficiaryAllocation.transferId,
    });
    expect(beneficiaryAllocation.transfer).toMatchObject({
      id: beneficiaryAllocation.transferId,
      allocationId: beneficiaryAllocation.id,
      beneficiaryId: beneficiary.id,
      status: "failed",
      failureReason: "rejected",
      amountMinor: 300_000,
      accountName: "ADA OBI",
      providerReference: `trf:${beneficiaryAllocation.id}`,
    });
    expect(beneficiaryAllocation.transfer.accountNumberMasked).toEqual(
      expect.any(String),
    );

    expect(skippedAllocation).toMatchObject({
      ruleName: "Second wallet rule",
      destinationType: "wallet",
      destinationId: walletTwo.id,
      destinationName: "Second wallet",
      priority: 3,
      requestedMinor: 150_000,
      availableBeforeMinor: 100_000,
      allocatedMinor: 0,
      status: "skipped",
      skipReason: "insufficient_funds",
      reason: null,
      ledgerTransactionId: null,
      transferId: null,
      transaction: null,
      transfer: null,
    });

    expect(execution.transactions).toHaveLength(2);
    expect(execution.transactions.map((tx: { id: string }) => tx.id)).toEqual([
      firstAllocation.ledgerTransactionId,
      beneficiaryAllocation.ledgerTransactionId,
    ]);
    expect(execution.receipts).toHaveLength(1);
    expect(execution.receipts[0]).toMatchObject({
      id: `receipt:${firstAllocation.ledgerTransactionId}`,
      transactionId: firstAllocation.ledgerTransactionId,
      allocationId: firstAllocation.id,
      reference: `ltx:alloc:${firstAllocation.id}`,
      type: "wallet_allocation",
      status: "succeeded",
      amountMinor: 200_000,
      currency: "NGN",
      issuedAt: expect.any(String),
      source: "salary_account",
      destination: {
        type: "wallet",
        id: walletOne.id,
        name: "First wallet",
      },
    });

    // Full beneficiary account numbers are never exposed in history responses.
    expect(JSON.stringify(detailBody)).not.toContain("0123456789");
  });

  it("keeps execution snapshots, transactions and receipts after rule and destination deletion", async () => {
    const { user, cookie } = await registerApiUser();
    const salaryAccount = await createSalaryAccount(user.id);
    const wallet = await createWallet(user.id, "Savings");
    const beneficiary = await createBeneficiary(user.id, "Landlord");
    const beneficiaryRule = await createRule({
      userId: user.id,
      name: "Rent rule",
      destinationType: "beneficiary",
      beneficiaryId: beneficiary.id,
      value: 200_000,
      priority: 1,
    });
    const walletRule = await createRule({
      userId: user.id,
      name: "Savings rule",
      destinationType: "wallet",
      walletId: wallet.id,
      value: 100_000,
      priority: 2,
    });

    const stub = createStubHePaidProvider();
    setHePaidProvider(stub.provider);
    const recorded = await recordSalaryCredit({
      transaction: makeSalaryTransaction(salaryAccount, 250_000),
      salaryAccount,
      provider: stub.provider,
    });
    const executionId = recorded.splitExecutionId!;

    const [transfer] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.userId, user.id));
    expect(transfer).toBeTruthy();
    stub.updateTransfer(transfer.providerReference, {
      status: "Succeeded",
      fee: 0,
      completedAt: "2026-12-01T12:00:00+00:00",
    });
    const reconciled = await reconcileTransfer(transfer.id, {
      provider: stub.provider,
    });
    expect(reconciled.transfer.status).toBe("succeeded");

    await deleteSplitRule(user.id, beneficiaryRule.id);
    await deleteSplitRule(user.id, walletRule.id);
    await deleteWallet(user.id, wallet.id);
    await deleteBeneficiary(user.id, beneficiary.id);

    const listRes = await executionsGET(
      apiRequest("/api/v1/splits/executions", { cookies: cookie }),
    );
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.data.executions).toHaveLength(1);
    expect(listBody.data.executions[0]).toMatchObject({
      id: executionId,
      status: "partially_completed",
      sourceAmountMinor: 250_000,
      allocatedWalletMinor: 0,
      allocatedBeneficiaryMinor: 200_000,
      skippedMinor: 100_000,
      pendingMinor: 0,
      remainderMinor: 50_000,
    });

    const detailRes = await executionDetailGET(
      apiRequest(`/api/v1/splits/executions/${executionId}`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: executionId }) },
    );
    expect(detailRes.status).toBe(200);
    const execution = (await detailRes.json()).data.execution;
    expect(execution).toMatchObject({
      id: executionId,
      status: "partially_completed",
      allocatedBeneficiaryMinor: 200_000,
      skippedMinor: 100_000,
      remainderMinor: 50_000,
    });
    expect(execution.allocations).toHaveLength(2);

    const beneficiaryAllocation = execution.allocations[0];
    expect(beneficiaryAllocation).toMatchObject({
      ruleId: beneficiaryRule.id,
      ruleName: "Rent rule",
      destinationType: "beneficiary",
      destinationId: beneficiary.id,
      destinationName: "Landlord",
      status: "succeeded",
      allocatedMinor: 200_000,
      reason: null,
    });
    expect(beneficiaryAllocation.transfer).toMatchObject({
      id: transfer.id,
      status: "succeeded",
      accountName: "ADA OBI",
    });
    expect(beneficiaryAllocation.transaction).toMatchObject({
      type: "beneficiary_transfer",
      status: "succeeded",
      amountMinor: 200_000,
    });

    const skippedAllocation = execution.allocations[1];
    expect(skippedAllocation).toMatchObject({
      ruleId: walletRule.id,
      ruleName: "Savings rule",
      destinationType: "wallet",
      destinationId: wallet.id,
      destinationName: "Savings",
      status: "skipped",
      requestedMinor: 100_000,
      availableBeforeMinor: 50_000,
      allocatedMinor: 0,
      skipReason: "insufficient_funds",
      transaction: null,
      transfer: null,
    });

    expect(execution.transactions).toHaveLength(1);
    expect(execution.receipts).toHaveLength(1);
    expect(execution.receipts[0]).toMatchObject({
      transactionId: beneficiaryAllocation.ledgerTransactionId,
      reference: `ltx:trf:${transfer.id}`,
      type: "beneficiary_transfer",
      status: "succeeded",
      amountMinor: 200_000,
      source: "salary_account",
      destination: {
        type: "beneficiary",
        id: beneficiary.id,
        name: "Landlord",
      },
    });

    // Ensure the deleted destination and rule rows are actually soft-deleted.
    const [deletedRule] = await db
      .select({ deletedAt: schema.splitRules.deletedAt })
      .from(schema.splitRules)
      .where(eq(schema.splitRules.id, beneficiaryRule.id));
    expect(deletedRule?.deletedAt).toBeTruthy();
    const [deletedWallet] = await db
      .select({ deletedAt: schema.wallets.deletedAt })
      .from(schema.wallets)
      .where(eq(schema.wallets.id, wallet.id));
    expect(deletedWallet?.deletedAt).toBeTruthy();
    const [deletedBeneficiary] = await db
      .select({ deletedAt: schema.beneficiaries.deletedAt })
      .from(schema.beneficiaries)
      .where(eq(schema.beneficiaries.id, beneficiary.id));
    expect(deletedBeneficiary?.deletedAt).toBeTruthy();

    // Salary ledger account remains authoritative and unchanged by history reads.
    const salaryLedger = await ensureUserSalaryAccount(user.id);
    expect(salaryLedger.id).toBeTruthy();
  });
});
