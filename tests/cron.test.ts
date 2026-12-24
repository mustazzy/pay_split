import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { GET as cronJobsGET } from "@/app/api/cron/jobs/route";
import { GET as cronReconcileGET } from "@/app/api/cron/reconcile/route";
import * as schema from "@/lib/db/schema";
import { env } from "@/lib/env";
import { HePaidError } from "@/lib/hepaid/errors";
import {
  setHePaidProvider,
  type HePaidProvider,
} from "@/lib/hepaid/provider";
import type { HePaidTransaction } from "@/lib/hepaid/transactions";
import type {
  HePaidCreateTransferInput,
  HePaidTransfer,
  HePaidTransferStatus,
} from "@/lib/hepaid/transfers";
import { enqueueJob } from "@/lib/jobs/queue";
import {
  ensurePlatformAccounts,
  ensureUserSalaryAccount,
} from "@/lib/ledger/accounts";
import { postLedgerTransaction } from "@/lib/ledger/posting";
import { recordSalaryCredit } from "@/lib/salary-payments/service";
import { initiateTransferForAllocation } from "@/lib/transfers/service";
import { protectBeneficiaryAccountNumber } from "@/lib/beneficiaries/protection";
import { createTestDb } from "./helpers/db";

const { db, client } = createTestDb();
const createdUserIds = new Set<string>();
const EMAIL_PREFIX = "cron-reconcile-test-";

function makeTransferDto(
  input: HePaidCreateTransferInput,
  overrides: Partial<HePaidTransfer> = {},
): HePaidTransfer {
  return {
    id: `trf-provider-${randomUUID()}`,
    reference: input.reference,
    batchReference: null,
    sourceWallet: null,
    mode: "Test",
    status: "Pending",
    amount: input.amount,
    currency: input.currency,
    fee: 0,
    recipient: {
      bankCode: input.recipient.bankCode,
      bankName: input.recipient.bankName ?? null,
      accountNumber: input.recipient.accountNumber,
      accountName: input.recipient.accountName,
    },
    narration: input.narration,
    metadata: input.metadata ?? null,
    gateway: "monnify",
    failureReason: null,
    productId: "product-1",
    organizationId: "org-1",
    createdAt: "2026-11-01T15:31:35+00:00",
    completedAt: null,
    ...overrides,
  };
}

function makeProvider(
  handlers: {
    create?: (
      input: HePaidCreateTransferInput,
      idempotencyKey: string,
    ) => Promise<HePaidTransfer> | HePaidTransfer;
    get?: (reference: string) => Promise<HePaidTransfer> | HePaidTransfer;
    verify?: (reference: string) => Promise<HePaidTransaction> | HePaidTransaction;
  } = {},
) {
  const calls = {
    create: [] as Array<{
      input: HePaidCreateTransferInput;
      idempotencyKey: string;
    }>,
    get: [] as string[],
    verify: [] as string[],
  };

  const provider: HePaidProvider = {
    async createVirtualAccount() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async getVirtualAccount() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async listVirtualAccountTransactions() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async verifyTransaction(reference) {
      calls.verify.push(reference);
      if (handlers.verify) return handlers.verify(reference);
      throw new HePaidError("not_found", "Not found.", { status: 404 });
    },
    async listBanks() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async resolveBankAccount() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async createTransfer(input, idempotencyKey) {
      calls.create.push({ input, idempotencyKey });
      if (handlers.create) return handlers.create(input, idempotencyKey);
      return makeTransferDto(input);
    },
    async getTransfer(reference) {
      calls.get.push(reference);
      if (handlers.get) return handlers.get(reference);
      throw new HePaidError("not_found", "Not found.", { status: 404 });
    },
    async listTransfers() {
      return { items: [], page: 1, pageSize: 25, totalCount: 0 };
    },
  };
  return { provider, calls };
}

async function createUser(kycStatus: "approved" | "pending_review" = "approved") {
  const userId = randomUUID();
  createdUserIds.add(userId);
  const now = new Date();
  await db.insert(schema.users).values({
    id: userId,
    email: `${EMAIL_PREFIX}${userId}@example.test`,
    firstName: "Cron",
    lastName: "Tester",
    name: "Cron Tester",
    emailVerified: true,
  });
  await db.insert(schema.userProfiles).values({
    userId,
    countryCode: "NG",
    phone: "08012345678",
    phoneE164: "+2348012345678",
    kycStatus,
    updatedAt: now,
  });
  return userId;
}

async function createTransferFixture() {
  const userId = await createUser();
  const now = new Date();
  const platform = await ensurePlatformAccounts();
  const salary = await ensureUserSalaryAccount(userId);

  await postLedgerTransaction({
    reference: `sal:cron-test:${randomUUID()}`,
    idempotencyKey: `sal:cron-test:${randomUUID()}`,
    type: "salary_received",
    status: "succeeded",
    userId,
    amountMinor: 1_000_000,
    entries: [
      {
        accountId: platform.platform_cash.id,
        direction: "debit",
        amountMinor: 1_000_000,
      },
      {
        accountId: salary.id,
        direction: "credit",
        amountMinor: 1_000_000,
      },
    ],
  });

  const protectedAccount = protectBeneficiaryAccountNumber("0123456789");
  const [beneficiary] = await db
    .insert(schema.beneficiaries)
    .values({
      userId,
      name: "Landlord",
      category: "rent",
      bankCode: "058",
      bankName: "Guaranty Trust Bank",
      accountNumberMasked: protectedAccount.accountNumberMasked,
      accountNumberEncrypted: protectedAccount.accountNumberEncrypted,
      accountName: "ADA OBI",
      narration: "Rent payment",
      resolvedAt: now,
    })
    .returning();
  const [rule] = await db
    .insert(schema.splitRules)
    .values({
      userId,
      name: "Rent rule",
      destinationType: "beneficiary",
      beneficiaryId: beneficiary.id,
      method: "fixed",
      value: 200_000,
      priority: 1,
      status: "active",
      activatedAt: now,
    })
    .returning();
  const executionReference = `split:cron:${randomUUID()}`;
  const [execution] = await db
    .insert(schema.splitExecutions)
    .values({
      userId,
      trigger: "manual",
      reference: executionReference,
      idempotencyKey: executionReference,
      currency: "NGN",
      sourceAmountMinor: 1_000_000,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  const [allocation] = await db
    .insert(schema.splitAllocations)
    .values({
      executionId: execution.id,
      ruleId: rule.id,
      idempotencyRef: `alloc:cron:${randomUUID()}`,
      ruleName: rule.name,
      destinationType: "beneficiary",
      destinationId: beneficiary.id,
      destinationName: beneficiary.name,
      method: "fixed",
      value: 200_000,
      priority: 1,
      requestedMinor: 200_000,
      availableBeforeMinor: 1_000_000,
      allocatedMinor: 200_000,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return { userId, executionId: execution.id, allocationId: allocation.id };
}

async function createPendingSalaryPayment() {
  const userId = await createUser();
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
      accountName: "Cron Tester",
      status: "active",
      provisionedAt: now,
    })
    .returning();

  const transaction: HePaidTransaction = {
    id: `txn-${randomUUID()}`,
    reference: `va-${randomUUID()}`,
    mode: "Test",
    status: "Pending",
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
  };
  const recorded = await recordSalaryCredit({ transaction, salaryAccount: account });
  expect(recorded.status).toBe("pending");
  return { userId, account, transaction, paymentId: recorded.salaryPaymentId! };
}

async function cleanupFixtures() {
  await db.delete(schema.jobs);
  await db.delete(schema.webhookEvents);
  await db
    .delete(schema.auditLogs)
    .where(
      sql`${schema.auditLogs.entityType} in ('transfer', 'split_execution')`,
    );

  const ids = [...createdUserIds];
  if (ids.length === 0) return;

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
    await db.delete(schema.transfers).where(inArray(schema.transfers.userId, ids));

    const executions = await db
      .select({ id: schema.splitExecutions.id })
      .from(schema.splitExecutions)
      .where(inArray(schema.splitExecutions.userId, ids));
    if (executions.length > 0) {
      await db.delete(schema.splitAllocations).where(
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
      .delete(schema.salaryPayments)
      .where(inArray(schema.salaryPayments.userId, ids));
    await db
      .delete(schema.salaryAccounts)
      .where(inArray(schema.salaryAccounts.userId, ids));
    await db
      .delete(schema.splitRules)
      .where(inArray(schema.splitRules.userId, ids));
    await db
      .delete(schema.beneficiaries)
      .where(inArray(schema.beneficiaries.userId, ids));
    await db.delete(schema.wallets).where(inArray(schema.wallets.userId, ids));

    const transactions = await db
      .select({ id: schema.ledgerTransactions.id })
      .from(schema.ledgerTransactions)
      .where(inArray(schema.ledgerTransactions.userId, ids));
    if (transactions.length > 0) {
      await db.delete(schema.ledgerEntries).where(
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
  // Reconcile scans every open transfer; start each test from a clean slate
  // so transfers left behind by other test files cannot affect the counts.
  await db.execute(
    sql`ALTER TABLE "transfers" DISABLE TRIGGER "transfers_no_hard_delete"`,
  );
  try {
    await db.update(schema.splitAllocations).set({ transferId: null });
    await db.delete(schema.transfers);
  } finally {
    await db.execute(
      sql`ALTER TABLE "transfers" ENABLE TRIGGER "transfers_no_hard_delete"`,
    );
  }
  setHePaidProvider(null);
});

afterEach(async () => {
  setHePaidProvider(null);
  await cleanupFixtures();
  createdUserIds.clear();
});

afterAll(async () => {
  setHePaidProvider(null);
  await cleanupFixtures();
  await client.end({ timeout: 5 });
});

describe("protected cron routes", () => {
  it("rejects missing or invalid cron credentials and accepts bearer or query secret", async () => {
    const missing = await cronReconcileGET(
      new Request("http://localhost:3000/api/cron/reconcile"),
    );
    expect(missing.status).toBe(401);
    expect((await missing.json()).error.code).toBe("UNAUTHORIZED");

    const wrong = await cronJobsGET(
      new Request("http://localhost:3000/api/cron/jobs", {
        headers: { authorization: "Bearer definitely-wrong-secret" },
      }),
    );
    expect(wrong.status).toBe(401);

    const bearer = await cronReconcileGET(
      new Request("http://localhost:3000/api/cron/reconcile", {
        headers: { authorization: `Bearer ${env.CRON_SECRET}` },
      }),
    );
    expect(bearer.status).toBe(200);

    const query = await cronJobsGET(
      new Request(
        `http://localhost:3000/api/cron/jobs?secret=${encodeURIComponent(env.CRON_SECRET)}`,
      ),
    );
    expect(query.status).toBe(200);
    expect((await query.json()).data.processed).toBe(0);
  });

  it("processes due durable jobs and skips future jobs", async () => {
    const eventId = `evt-${randomUUID()}`;
    const [event] = await db
      .insert(schema.webhookEvents)
      .values({
        provider: "hepaid",
        eventId,
        eventType: "ping",
        payload: {
          id: eventId,
          type: "ping",
          createdAt: "2026-12-21T10:00:00+00:00",
          mode: "Test",
          data: { message: "Hello from HePaid", endpointId: "endpoint-1" },
        },
        status: "queued",
        attempts: 0,
      })
      .returning();
    const { job } = await enqueueJob(db, {
      type: "hepaid.webhook",
      dedupeKey: `wh:hepaid:${eventId}`,
      payload: { webhookEventId: event.id },
    });
    const { job: futureJob } = await enqueueJob(db, {
      type: "hepaid.webhook",
      dedupeKey: `wh:hepaid:future-${randomUUID()}`,
      payload: { webhookEventId: event.id },
      runAfter: new Date(Date.now() + 60_000),
    });

    const response = await cronJobsGET(
      new Request("http://localhost:3000/api/cron/jobs", {
        headers: { authorization: `Bearer ${env.CRON_SECRET}` },
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toMatchObject({
      due: 1,
      processed: 1,
      succeeded: 1,
      pending: 0,
      dead: 0,
    });

    const [processedEvent] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.id, event.id));
    expect(processedEvent.status).toBe("ignored");
    const [processedJob] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.id, job.id));
    expect(processedJob.status).toBe("succeeded");
    const [stillPending] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.id, futureJob.id));
    expect(stillPending.status).toBe("pending");
  });

  it("resolves a simulated pending transfer and finalizes its allocation and execution", async () => {
    const fixture = await createTransferFixture();
    let providerTransferId = "";
    const { provider, calls } = makeProvider({
      create(input) {
        const created = makeTransferDto(input, {
          status: "Pending" as HePaidTransferStatus,
        });
        providerTransferId = created.id;
        return created;
      },
      get(reference) {
        return makeTransferDto(
          {
            reference,
            amount: 200_000,
            currency: "NGN",
            recipient: {
              bankCode: "058",
              bankName: "Guaranty Trust Bank",
              accountNumber: "0123456789",
              accountName: "ADA OBI",
            },
            narration: "Rent payment",
            metadata: null,
          },
          {
            id: providerTransferId,
            status: "Succeeded",
            fee: 0,
            completedAt: "2026-11-01T16:02:10+00:00",
          },
        );
      },
    });
    setHePaidProvider(provider);

    const initiated = await initiateTransferForAllocation(fixture.allocationId);
    expect(initiated.transfer.status).toBe("pending");

    const response = await cronReconcileGET(
      new Request("http://localhost:3000/api/cron/reconcile", {
        headers: { authorization: `Bearer ${env.CRON_SECRET}` },
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.transfers).toMatchObject({
      scanned: 1,
      updated: 1,
      errors: 0,
    });

    const [transfer] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, initiated.transfer.id));
    expect(transfer).toMatchObject({
      status: "succeeded",
      providerTransferId,
      failureReason: null,
    });
    const [allocation] = await db
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.id, fixture.allocationId));
    expect(allocation.status).toBe("succeeded");
    const [execution] = await db
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.id, fixture.executionId));
    expect(execution).toMatchObject({
      status: "successful",
      failureReason: null,
    });
    expect(execution.completedAt).toBeTruthy();

    const [ledger] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        eq(
          schema.ledgerTransactions.reference,
          `ltx:trf:${initiated.transfer.id}`,
        ),
      );
    expect(ledger.status).toBe("succeeded");
    expect(calls.get).toEqual([`trf:${fixture.allocationId}`]);
  });

  it("retries a safe uncertain failure with the same key and logs the attempt", async () => {
    const fixture = await createTransferFixture();
    let attempts = 0;
    const { provider, calls } = makeProvider({
      create(input) {
        attempts += 1;
        if (attempts === 1) {
          throw new HePaidError("timeout", "HePaid request timed out.", {
            retryable: true,
          });
        }
        return makeTransferDto(input, {
          id: "provider-cron-retry",
          status: "Pending",
          fee: 0,
        });
      },
      get() {
        throw new HePaidError("not_found", "Not found.", { status: 404 });
      },
    });
    setHePaidProvider(provider);

    const first = await initiateTransferForAllocation(fixture.allocationId);
    expect(first.transfer).toMatchObject({
      status: "uncertain",
      attemptCount: 1,
    });

    const response = await cronReconcileGET(
      new Request("http://localhost:3000/api/cron/reconcile", {
        headers: { authorization: `Bearer ${env.CRON_SECRET}` },
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.transfers).toMatchObject({
      scanned: 1,
      retried: 1,
      errors: 0,
    });

    const [transfer] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, first.transfer.id));
    expect(transfer).toMatchObject({
      status: "pending",
      attemptCount: 2,
      providerTransferId: "provider-cron-retry",
    });
    expect(calls.create).toHaveLength(2);
    expect(calls.create[0].idempotencyKey).toBe(calls.create[1].idempotencyKey);
    expect(calls.create[0].input.reference).toBe(calls.create[1].input.reference);

    const retryAudits = await db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.entityType, "transfer"),
          eq(schema.auditLogs.entityId, first.transfer.id),
          eq(schema.auditLogs.action, "transfer.retry_attempt"),
        ),
      );
    expect(retryAudits).toHaveLength(1);
    expect(retryAudits[0].metadata).toMatchObject({
      attemptCount: 2,
      previousStatus: "uncertain",
      providerReference: `trf:${fixture.allocationId}`,
    });
  });

  it("verifies pending salary credits and finalizes them through the cron route", async () => {
    const fixture = await createPendingSalaryPayment();
    const confirmed: HePaidTransaction = {
      ...fixture.transaction,
      status: "Succeeded",
    };
    const { provider, calls } = makeProvider({
      verify() {
        return confirmed;
      },
    });
    setHePaidProvider(provider);

    const response = await cronReconcileGET(
      new Request("http://localhost:3000/api/cron/reconcile", {
        headers: { authorization: `Bearer ${env.CRON_SECRET}` },
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.salaryPayments).toMatchObject({
      scanned: 1,
      confirmed: 1,
      stillPending: 0,
      failed: 0,
    });

    const [payment] = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.id, fixture.paymentId));
    expect(payment).toMatchObject({
      status: "confirmed",
      providerTransactionId: fixture.transaction.id,
    });
    expect(payment.confirmedAt).toBeTruthy();
    expect(calls.verify).toEqual([fixture.transaction.reference]);
  });
});
