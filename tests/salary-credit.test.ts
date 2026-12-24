import { createHmac, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { POST as hePaidWebhookPOST } from "@/app/api/webhooks/hepaid/route";
import * as schema from "@/lib/db/schema";
import { env } from "@/lib/env";
import { HePaidError } from "@/lib/hepaid/errors";
import {
  setHePaidProvider,
  type HePaidProvider,
} from "@/lib/hepaid/provider";
import type {
  HePaidListTransactionsOptions,
  HePaidTransaction,
  HePaidTransactionPage,
} from "@/lib/hepaid/transactions";
import { setBackgroundTaskScheduler } from "@/lib/jobs/scheduler";
import { processJob } from "@/lib/jobs/worker";
import { getAccountBalance } from "@/lib/ledger/balances";
import {
  reconcilePendingSalaryPayments,
  reconcileSalaryAccountCredits,
  recordSalaryCredit,
} from "@/lib/salary-payments/service";
import { createTestDb } from "./helpers/db";

const { db, client } = createTestDb();
const WEBHOOK_SECRET = env.HEPAID_WEBHOOK_SECRET;
const EMAIL_PREFIX = "salary-credit-test-";

const createdUserIds: string[] = [];
let scheduledTasks: Array<() => Promise<void>> = [];

function sign(rawBody: string, timestamp: number) {
  const signature = createHmac("sha256", WEBHOOK_SECRET)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

async function createSalaryUser(
  options: { kycApproved?: boolean; activeRules?: boolean } = {},
) {
  const userId = randomUUID();
  const now = new Date();
  const [user] = await db
    .insert(schema.users)
    .values({
      id: userId,
      email: `${EMAIL_PREFIX}${userId}@example.test`,
      firstName: "Salary",
      lastName: "Tester",
      name: "Salary Tester",
      emailVerified: true,
    })
    .returning();
  createdUserIds.push(userId);

  const [profile] = await db
    .insert(schema.userProfiles)
    .values({
      userId,
      countryCode: "NG",
      phone: "08012345678",
      phoneE164: "+2348012345678",
      kycStatus: options.kycApproved === false ? "pending_review" : "approved",
      updatedAt: now,
    })
    .returning();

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
      accountName: "Salary Tester",
      status: "active",
      provisionedAt: now,
    })
    .returning();

  if (options.activeRules) {
    const [wallet] = await db
      .insert(schema.wallets)
      .values({
        userId,
        name: "Rent",
        category: "rent",
      })
      .returning();
    await db.insert(schema.splitRules).values({
      userId,
      name: "Rent rule",
      destinationType: "wallet",
      walletId: wallet.id,
      method: "fixed",
      value: 100_000,
      priority: 1,
      status: "active",
      activatedAt: now,
    });
  }

  return { user, profile, account };
}

function makeTransaction(
  account: typeof schema.salaryAccounts.$inferSelect,
  overrides: Partial<HePaidTransaction> = {},
): HePaidTransaction {
  return {
    id: `txn-${randomUUID()}`,
    reference: `va-${randomUUID()}`,
    mode: "Test",
    status: "Succeeded",
    amount: 2_300_000,
    currency: "NGN",
    amountPaid: 2_300_000,
    amountRefunded: 0,
    fee: 46_000,
    feeBearer: "Organization",
    amountDue: 2_300_000,
    paidAt: "2026-11-01T15:31:35+00:00",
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
    createdAt: "2026-11-01T15:31:35+00:00",
    ...overrides,
  };
}

function creditEvent(
  account: typeof schema.salaryAccounts.$inferSelect,
  transaction: HePaidTransaction,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: `evt-${randomUUID()}`,
    type: "virtual_account.credited",
    createdAt: "2026-11-01T15:31:36+00:00",
    mode: "Test",
    data: {
      transaction,
      virtualAccount: {
        id: account.providerAccountId,
        reference: account.providerReference,
        mode: "Test",
        status: "Active",
        currency: "NGN",
        accountName: "Salary Tester",
        accounts: [],
      },
    },
    ...overrides,
  };
}

function makeProvider(
  handlers: {
    list?: (
      reference: string,
      options?: HePaidListTransactionsOptions,
    ) => Promise<HePaidTransactionPage> | HePaidTransactionPage;
    verify?: (
      reference: string,
      idempotencyKey: string,
    ) => Promise<HePaidTransaction> | HePaidTransaction;
  } = {},
) {
  const calls = {
    list: [] as Array<{
      reference: string;
      options?: HePaidListTransactionsOptions;
    }>,
    verify: [] as Array<{ reference: string; idempotencyKey: string }>,
  };

  const provider: HePaidProvider = {
    async createVirtualAccount() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async getVirtualAccount() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async listVirtualAccountTransactions(reference, options) {
      calls.list.push({ reference, options });
      if (handlers.list) return handlers.list(reference, options);
      return {
        items: [],
        page: options?.page ?? 1,
        pageSize: options?.pageSize ?? 50,
        totalCount: 0,
      };
    },
    async verifyTransaction(reference, idempotencyKey) {
      calls.verify.push({ reference, idempotencyKey });
      if (handlers.verify) return handlers.verify(reference, idempotencyKey);
      throw new HePaidError("not_found", "Not found.", { status: 404 });
    },
    async listBanks() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async resolveBankAccount() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async createTransfer() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async getTransfer() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async listTransfers() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
  };
  return { provider, calls };
}

function pageOf(
  items: HePaidTransaction[],
  options?: HePaidListTransactionsOptions,
): HePaidTransactionPage {
  return {
    items,
    page: options?.page ?? 1,
    pageSize: options?.pageSize ?? 100,
    totalCount: items.length,
  };
}

async function sendWebhook(event: Record<string, unknown>) {
  const rawBody = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const headers = new Headers({
    "content-type": "application/json",
    "hepaid-signature": sign(rawBody, timestamp),
    "hepaid-event-id": String(event.id),
    "hepaid-event-type": String(event.type),
  });
  return hePaidWebhookPOST(
    new Request("http://localhost:3000/api/webhooks/hepaid", {
      method: "POST",
      headers,
      body: rawBody,
    }),
  );
}

async function runScheduledTasks() {
  const tasks = scheduledTasks;
  scheduledTasks = [];
  for (const task of tasks) {
    await task();
  }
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

async function cleanupFixtures() {
  await db.delete(schema.jobs);
  await db.delete(schema.webhookEvents);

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

  try {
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
    await db
      .delete(schema.userProfiles)
      .where(inArray(schema.userProfiles.userId, ids));
    await db.delete(schema.users).where(inArray(schema.users.id, ids));
  } finally {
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
  scheduledTasks = [];
  setBackgroundTaskScheduler((task) => {
    scheduledTasks.push(task);
  });
  await db.delete(schema.jobs);
  await db.delete(schema.webhookEvents);
});

afterEach(async () => {
  await cleanupFixtures();
  createdUserIds.length = 0;
  setHePaidProvider(null);
  setBackgroundTaskScheduler(null);
});

afterAll(async () => {
  await cleanupFixtures();
  await client.end({ timeout: 5 });
});

describe("salary credit handling", () => {
  it("records a confirmed credit once, posts balanced ledger entries, and triggers one automatic execution", async () => {
    const { user, account } = await createSalaryUser({ activeRules: true });
    const transaction = makeTransaction(account);
    const { provider, calls } = makeProvider({
      list: (_reference, options) => pageOf([transaction], options),
    });
    setHePaidProvider(provider);

    const event = creditEvent(account, transaction);
    const first = await sendWebhook(event);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ data: { received: true } });
    expect(scheduledTasks).toHaveLength(1);

    await runScheduledTasks();

    const [storedEvent] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.eventId, String(event.id)));
    expect(storedEvent).toMatchObject({
      status: "processed",
      attempts: 1,
      lastError: null,
    });
    expect(storedEvent.processedAt).toBeTruthy();

    const [job] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.dedupeKey, `wh:hepaid:${String(event.id)}`));
    expect(job).toMatchObject({ status: "succeeded", attempts: 1 });

    const payments = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, user.id));
    expect(payments).toHaveLength(1);
    const payment = payments[0];
    expect(payment).toMatchObject({
      userId: user.id,
      salaryAccountId: account.id,
      provider: "hepaid",
      providerTransactionId: transaction.id,
      providerReference: transaction.reference,
      amountMinor: 2_300_000,
      feeMinor: 46_000,
      currency: "NGN",
      status: "confirmed",
      sender: {
        accountName: "BOLA ADE",
        bankCode: "057",
        accountNumberMasked: "••••••6789",
      },
    });
    expect(payment.confirmedAt).toBeTruthy();
    expect(payment.paidAt?.toISOString()).toBe(
      new Date("2026-11-01T15:31:35+00:00").toISOString(),
    );
    expect(JSON.stringify(payment)).not.toContain("0123456789");

    const ledgerRows = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.userId, user.id));
    // One salary credit ledger transaction plus the automatic wallet split.
    expect(ledgerRows).toHaveLength(2);
    const ledgerTx = ledgerRows.find(
      (row) => row.reference === `sal:${payment.id}`,
    );
    expect(ledgerTx).toBeTruthy();
    expect(ledgerTx!).toMatchObject({
      reference: `sal:${payment.id}`,
      idempotencyKey: `sal:${payment.id}`,
      type: "salary_received",
      status: "succeeded",
      amountMinor: 2_300_000,
      salaryPaymentId: payment.id,
      currency: "NGN",
    });

    const entries = await ledgerEntries(ledgerTx!.id);
    expect(entries).toHaveLength(3);
    expect(entries).toEqual(
      expect.arrayContaining([
        {
          code: "platform_cash",
          direction: "debit",
          amountMinor: 2_254_000,
        },
        {
          code: "fee_expense",
          direction: "debit",
          amountMinor: 46_000,
        },
        {
          code: `user_salary:${user.id}`,
          direction: "credit",
          amountMinor: 2_300_000,
        },
      ]),
    );
    const totalDebits = entries
      .filter((entry) => entry.direction === "debit")
      .reduce((sum, entry) => sum + entry.amountMinor, 0);
    const totalCredits = entries
      .filter((entry) => entry.direction === "credit")
      .reduce((sum, entry) => sum + entry.amountMinor, 0);
    expect(totalDebits).toBe(totalCredits);

    const userSalaryAccount = await db
      .select()
      .from(schema.ledgerAccounts)
      .where(eq(schema.ledgerAccounts.code, `user_salary:${user.id}`));
    expect(userSalaryAccount).toHaveLength(1);
    const salaryBalance = await getAccountBalance(userSalaryAccount[0].id);
    expect(salaryBalance.postedBalanceMinor).toBe(2_200_000);
    expect(salaryBalance.availableBalanceMinor).toBe(2_200_000);

    const platformCash = await db
      .select()
      .from(schema.ledgerAccounts)
      .where(eq(schema.ledgerAccounts.code, "platform_cash"));
    const platformBalance = await getAccountBalance(platformCash[0].id);
    expect(platformBalance.postedBalanceMinor).toBeGreaterThanOrEqual(2_254_000);

    const executions = await db
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.userId, user.id));
    expect(executions).toHaveLength(1);
    expect(executions[0]).toMatchObject({
      userId: user.id,
      salaryPaymentId: payment.id,
      trigger: "automatic",
      reference: `split:auto:${payment.id}`,
      idempotencyKey: `split:auto:${payment.id}`,
      currency: "NGN",
      sourceAmountMinor: 2_300_000,
      status: "successful",
      allocatedWalletMinor: 100_000,
      allocatedBeneficiaryMinor: 0,
      skippedMinor: 0,
      pendingMinor: 0,
      remainderMinor: 2_200_000,
    });
    expect(executions[0].completedAt).toBeTruthy();

    const allocations = await db
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.executionId, executions[0].id));
    expect(allocations).toHaveLength(1);
    expect(allocations[0]).toMatchObject({
      executionId: executions[0].id,
      idempotencyRef: `alloc:${executions[0].id}:${allocations[0].ruleId}`,
      ruleName: "Rent rule",
      destinationType: "wallet",
      method: "fixed",
      value: 100_000,
      priority: 1,
      requestedMinor: 100_000,
      availableBeforeMinor: 2_300_000,
      allocatedMinor: 100_000,
      status: "succeeded",
      skipReason: null,
    });

    const [wallet] = await db
      .select()
      .from(schema.wallets)
      .where(eq(schema.wallets.userId, user.id));
    const [walletAccount] = await db
      .select()
      .from(schema.ledgerAccounts)
      .where(eq(schema.ledgerAccounts.code, `user_wallet:${wallet.id}`));
    const walletBalance = await getAccountBalance(walletAccount.id);
    expect(walletBalance.postedBalanceMinor).toBe(100_000);
    expect(walletBalance.availableBalanceMinor).toBe(100_000);

    const allocationLedger = ledgerRows.find(
      (row) => row.reference === `ltx:alloc:${allocations[0].id}`,
    );
    expect(allocationLedger).toMatchObject({
      type: "wallet_allocation",
      status: "succeeded",
      amountMinor: 100_000,
      splitExecutionId: executions[0].id,
      splitAllocationId: allocations[0].id,
    });
    expect(await ledgerEntries(allocationLedger!.id)).toEqual(
      expect.arrayContaining([
        {
          code: `user_salary:${user.id}`,
          direction: "debit",
          amountMinor: 100_000,
        },
        {
          code: `user_wallet:${wallet.id}`,
          direction: "credit",
          amountMinor: 100_000,
        },
      ]),
    );

    expect(calls.list).toHaveLength(1);
    expect(calls.list[0]).toMatchObject({
      reference: account.providerReference,
      options: { page: 1, pageSize: 100 },
    });
    expect(calls.verify).toHaveLength(0);

    // Same event id redelivery: 200 no-op, no new job.
    const duplicate = await sendWebhook(event);
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({
      data: { received: true, duplicate: true },
    });
    expect(scheduledTasks).toHaveLength(0);

    // A new event id carrying the same provider transaction is also idempotent.
    const secondEvent = creditEvent(account, transaction);
    const second = await sendWebhook(secondEvent);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ data: { received: true } });
    expect(scheduledTasks).toHaveLength(1);
    await runScheduledTasks();

    expect(
      await db
        .select()
        .from(schema.salaryPayments)
        .where(eq(schema.salaryPayments.userId, user.id)),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.userId, user.id)),
    ).toHaveLength(2);
    expect(
      await db
        .select()
        .from(schema.splitExecutions)
        .where(eq(schema.splitExecutions.userId, user.id)),
    ).toHaveLength(1);
    expect(await ledgerEntries(ledgerTx!.id)).toHaveLength(3);
    expect(
      await db
        .select()
        .from(schema.splitAllocations)
        .where(eq(schema.splitAllocations.executionId, executions[0].id)),
    ).toHaveLength(1);

    const [secondEventRow] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.eventId, String(secondEvent.id)));
    expect(secondEventRow.status).toBe("processed");
    expect(calls.list).toHaveLength(2);
  });

  it("does not create an execution when the user has no active rules", async () => {
    const { user, account } = await createSalaryUser();
    const transaction = makeTransaction(account);

    const result = await recordSalaryCredit({
      transaction,
      salaryAccount: account,
    });
    expect(result).toMatchObject({
      outcome: "processed",
      status: "confirmed",
      created: true,
      splitExecutionId: null,
    });

    const payments = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, user.id));
    expect(payments).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.splitExecutions)
        .where(eq(schema.splitExecutions.userId, user.id)),
    ).toHaveLength(0);
  });

  it("ignores credits to unknown virtual accounts without touching the provider or ledger", async () => {
    const { user } = await createSalaryUser({ activeRules: true });
    const otherAccount = {
      providerAccountId: `va-${randomUUID()}`,
      providerReference: `unknown_${randomUUID()}`,
    };
    const transaction = makeTransaction(
      { providerAccountId: otherAccount.providerAccountId } as typeof schema.salaryAccounts.$inferSelect,
      { virtualAccountId: otherAccount.providerAccountId },
    );
    const { provider, calls } = makeProvider({
      list: (_reference, options) => pageOf([transaction], options),
    });
    setHePaidProvider(provider);

    const event = creditEvent(
      {
        providerAccountId: otherAccount.providerAccountId,
        providerReference: otherAccount.providerReference,
      } as typeof schema.salaryAccounts.$inferSelect,
      transaction,
    );
    const response = await sendWebhook(event);
    expect(response.status).toBe(200);
    await runScheduledTasks();

    const [storedEvent] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.eventId, String(event.id)));
    expect(storedEvent).toMatchObject({ status: "ignored", attempts: 1 });
    expect(calls.list).toHaveLength(0);
    expect(calls.verify).toHaveLength(0);

    expect(
      await db
        .select()
        .from(schema.salaryPayments)
        .where(eq(schema.salaryPayments.userId, user.id)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.splitExecutions)
        .where(eq(schema.splitExecutions.userId, user.id)),
    ).toHaveLength(0);
  });

  it("credits the full amount without fee expense when the customer bears the fee", async () => {
    const { user, account } = await createSalaryUser();
    const transaction = makeTransaction(account, {
      amount: 2_000_000,
      amountPaid: 2_050_000,
      amountDue: 2_050_000,
      fee: 50_000,
      feeBearer: "Customer",
    });

    const result = await recordSalaryCredit({
      transaction,
      salaryAccount: account,
    });
    expect(result).toMatchObject({ outcome: "processed", status: "confirmed" });

    const payment = (
      await db
        .select()
        .from(schema.salaryPayments)
        .where(eq(schema.salaryPayments.userId, user.id))
    )[0];
    expect(payment).toMatchObject({
      amountMinor: 2_000_000,
      feeMinor: 50_000,
      status: "confirmed",
    });

    const ledgerTx = (
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.userId, user.id))
    )[0];
    const entries = await ledgerEntries(ledgerTx.id);
    expect(entries).toHaveLength(2);
    expect(entries).toEqual(
      expect.arrayContaining([
        {
          code: "platform_cash",
          direction: "debit",
          amountMinor: 2_000_000,
        },
        {
          code: `user_salary:${user.id}`,
          direction: "credit",
          amountMinor: 2_000_000,
        },
      ]),
    );
    expect(entries.some((entry) => entry.code === "fee_expense")).toBe(false);

    const salaryAccount = (
      await db
        .select()
        .from(schema.ledgerAccounts)
        .where(eq(schema.ledgerAccounts.code, `user_salary:${user.id}`))
    )[0];
    const balance = await getAccountBalance(salaryAccount.id);
    expect(balance.postedBalanceMinor).toBe(2_000_000);
    expect(balance.availableBalanceMinor).toBe(2_000_000);
  });

  it("keeps pending funds unavailable and confirms via verify during reconciliation", async () => {
    const { user, account } = await createSalaryUser({ activeRules: true });
    const pendingTransaction = makeTransaction(account, { status: "Pending" });
    const confirmedTransaction = {
      ...pendingTransaction,
      status: "Succeeded" as const,
    };

    let verifyResult: HePaidTransaction = pendingTransaction;
    const { provider, calls } = makeProvider({
      list: (_reference, options) => pageOf([pendingTransaction], options),
      verify: () => verifyResult,
    });
    setHePaidProvider(provider);

    const event = creditEvent(account, pendingTransaction);
    const response = await sendWebhook(event);
    expect(response.status).toBe(200);
    await runScheduledTasks();

    const pendingPayments = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, user.id));
    expect(pendingPayments).toHaveLength(1);
    expect(pendingPayments[0]).toMatchObject({
      status: "pending",
      confirmedAt: null,
    });

    const pendingLedger = (
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.userId, user.id))
    )[0];
    expect(pendingLedger.status).toBe("pending");

    const pendingSalaryAccount = (
      await db
        .select()
        .from(schema.ledgerAccounts)
        .where(eq(schema.ledgerAccounts.code, `user_salary:${user.id}`))
    )[0];
    expect((await getAccountBalance(pendingSalaryAccount.id)).postedBalanceMinor).toBe(
      0,
    );
    expect(
      (await getAccountBalance(pendingSalaryAccount.id)).availableBalanceMinor,
    ).toBe(0);
    expect(
      await db
        .select()
        .from(schema.splitExecutions)
        .where(eq(schema.splitExecutions.userId, user.id)),
    ).toHaveLength(0);

    verifyResult = confirmedTransaction;
    const reconciled = await reconcilePendingSalaryPayments({ provider });
    expect(reconciled).toEqual({
      scanned: 1,
      confirmed: 1,
      stillPending: 0,
      failed: 0,
      ignored: 0,
    });

    const confirmedPayment = (
      await db
        .select()
        .from(schema.salaryPayments)
        .where(eq(schema.salaryPayments.userId, user.id))
    )[0];
    expect(confirmedPayment.status).toBe("confirmed");
    expect(confirmedPayment.confirmedAt).toBeTruthy();

    const confirmedLedger = (
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.userId, user.id))
    )[0];
    expect(confirmedLedger.status).toBe("succeeded");

    const balance = await getAccountBalance(pendingSalaryAccount.id);
    expect(balance.postedBalanceMinor).toBe(2_200_000);
    expect(balance.availableBalanceMinor).toBe(2_200_000);

    const executions = await db
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.userId, user.id));
    expect(executions).toHaveLength(1);
    expect(executions[0]).toMatchObject({
      salaryPaymentId: confirmedPayment.id,
      trigger: "automatic",
      status: "successful",
      allocatedWalletMinor: 100_000,
      remainderMinor: 2_200_000,
    });
    expect(calls.verify).toHaveLength(1);
    expect(calls.verify[0].reference).toBe(pendingTransaction.reference);
    expect(calls.verify[0].idempotencyKey).toContain(pendingPayments[0].id);

    // Already confirmed: a second reconcile pass has nothing left to do.
    const again = await reconcilePendingSalaryPayments({ provider });
    expect(again.scanned).toBe(0);
  });

  it("reconciles credits from provider list idempotently", async () => {
    const { user, account } = await createSalaryUser({ activeRules: true });
    const transaction = makeTransaction(account);
    const { provider, calls } = makeProvider({
      list: (_reference, options) => pageOf([transaction], options),
    });
    setHePaidProvider(provider);

    const first = await reconcileSalaryAccountCredits(account.id, { provider });
    expect(first).toEqual({
      salaryAccountId: account.id,
      scanned: 1,
      processed: 1,
      ignored: 0,
      createdPayments: 1,
    });

    const second = await reconcileSalaryAccountCredits(account.id, { provider });
    expect(second).toEqual({
      salaryAccountId: account.id,
      scanned: 1,
      processed: 1,
      ignored: 0,
      createdPayments: 0,
    });

    expect(
      await db
        .select()
        .from(schema.salaryPayments)
        .where(eq(schema.salaryPayments.userId, user.id)),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.userId, user.id)),
    ).toHaveLength(2);
    expect(
      await db
        .select()
        .from(schema.splitExecutions)
        .where(eq(schema.splitExecutions.userId, user.id)),
    ).toHaveLength(1);
    expect(calls.list).toHaveLength(2);
    expect(calls.verify).toHaveLength(0);
  });

  it("holds confirmed credits as pending until KYC is approved", async () => {
    const { user, account } = await createSalaryUser({
      kycApproved: false,
      activeRules: true,
    });
    const transaction = makeTransaction(account);
    const { provider } = makeProvider({
      list: (_reference, options) => pageOf([transaction], options),
      verify: () => transaction,
    });
    setHePaidProvider(provider);

    const event = creditEvent(account, transaction);
    const response = await sendWebhook(event);
    expect(response.status).toBe(200);
    await runScheduledTasks();

    const [heldPayment] = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, user.id));
    expect(heldPayment).toMatchObject({
      status: "pending",
      confirmedAt: null,
    });
    const [heldLedger] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.userId, user.id));
    expect(heldLedger.status).toBe("pending");
    const salaryAccount = (
      await db
        .select()
        .from(schema.ledgerAccounts)
        .where(eq(schema.ledgerAccounts.code, `user_salary:${user.id}`))
    )[0];
    expect((await getAccountBalance(salaryAccount.id)).availableBalanceMinor).toBe(
      0,
    );
    expect(
      await db
        .select()
        .from(schema.splitExecutions)
        .where(eq(schema.splitExecutions.userId, user.id)),
    ).toHaveLength(0);

    await db
      .update(schema.userProfiles)
      .set({ kycStatus: "approved", updatedAt: new Date() })
      .where(eq(schema.userProfiles.userId, user.id));

    const reconciled = await reconcilePendingSalaryPayments({ provider });
    expect(reconciled).toMatchObject({ scanned: 1, confirmed: 1 });

    const [confirmedPayment] = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, user.id));
    expect(confirmedPayment.status).toBe("confirmed");
    expect((await getAccountBalance(salaryAccount.id)).availableBalanceMinor).toBe(
      2_200_000,
    );
    const executions = await db
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.userId, user.id));
    expect(executions).toHaveLength(1);
    expect(executions[0]).toMatchObject({
      status: "successful",
      allocatedWalletMinor: 100_000,
    });
  });

  it("marks pending payments and ledger transactions failed when the provider reports failure", async () => {
    const { user, account } = await createSalaryUser();
    const pending = makeTransaction(account, { status: "Pending" });
    await recordSalaryCredit({ transaction: pending, salaryAccount: account });

    const failed = {
      ...pending,
      status: "Failed" as const,
      failureReason: "Gateway failed",
    };
    const result = await recordSalaryCredit({
      transaction: failed,
      salaryAccount: account,
    });
    expect(result).toMatchObject({ outcome: "processed", status: "failed" });

    const [payment] = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, user.id));
    expect(payment.status).toBe("failed");
    const [ledger] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.userId, user.id));
    expect(ledger.status).toBe("failed");
    const salaryAccount = (
      await db
        .select()
        .from(schema.ledgerAccounts)
        .where(eq(schema.ledgerAccounts.code, `user_salary:${user.id}`))
    )[0];
    expect((await getAccountBalance(salaryAccount.id)).availableBalanceMinor).toBe(
      0,
    );
    expect(
      await db
        .select()
        .from(schema.splitExecutions)
        .where(eq(schema.splitExecutions.userId, user.id)),
    ).toHaveLength(0);

    // Failed is terminal: a later success event cannot resurrect the payment.
    const resurrected = await recordSalaryCredit({
      transaction: { ...pending, status: "Succeeded" },
      salaryAccount: account,
    });
    expect(resurrected.status).toBe("failed");
    expect(
      await db
        .select()
        .from(schema.splitExecutions)
        .where(eq(schema.splitExecutions.userId, user.id)),
    ).toHaveLength(0);
  });

  it("retries provider verification failures through the durable job worker", async () => {
    const { user, account } = await createSalaryUser({ activeRules: true });
    const transaction = makeTransaction(account);
    let shouldFail = true;
    const { provider } = makeProvider({
      list: (_reference, options) => {
        if (shouldFail) {
          throw new HePaidError("timeout", "HePaid request timed out.", {
            retryable: true,
          });
        }
        return pageOf([transaction], options);
      },
    });
    setHePaidProvider(provider);

    const event = creditEvent(account, transaction);
    const response = await sendWebhook(event);
    expect(response.status).toBe(200);
    await runScheduledTasks();

    const [failedEvent] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.eventId, String(event.id)));
    expect(failedEvent).toMatchObject({
      status: "failed",
      attempts: 1,
      lastError: "processing_error",
    });

    const [retryJob] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.dedupeKey, `wh:hepaid:${String(event.id)}`));
    expect(retryJob).toMatchObject({
      status: "pending",
      attempts: 1,
      lastError: "timeout",
      lockedAt: null,
    });
    expect(retryJob.runAfter.getTime()).toBeGreaterThan(Date.now());
    expect(
      await db
        .select()
        .from(schema.salaryPayments)
        .where(eq(schema.salaryPayments.userId, user.id)),
    ).toHaveLength(0);

    shouldFail = false;
    await db
      .update(schema.jobs)
      .set({ runAfter: new Date(Date.now() - 1000) })
      .where(eq(schema.jobs.id, retryJob.id));
    const processed = await processJob(retryJob.id);
    expect(processed).toEqual({ jobId: retryJob.id, status: "succeeded" });

    const [finishedEvent] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.eventId, String(event.id)));
    expect(finishedEvent).toMatchObject({
      status: "processed",
      attempts: 2,
      lastError: null,
    });
    expect(
      await db
        .select()
        .from(schema.salaryPayments)
        .where(eq(schema.salaryPayments.userId, user.id)),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.splitExecutions)
        .where(eq(schema.splitExecutions.userId, user.id)),
    ).toHaveLength(1);
  });
});
