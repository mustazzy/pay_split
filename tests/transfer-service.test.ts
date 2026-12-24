import { createHmac, randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { GET as banksGET } from "@/app/api/v1/banks/route";
import { GET as resolveBankGET } from "@/app/api/v1/banks/resolve/route";
import { POST as transfersPOST } from "@/app/api/v1/transfers/route";
import { POST as hePaidWebhookPOST } from "@/app/api/webhooks/hepaid/route";
import * as schema from "@/lib/db/schema";
import { env } from "@/lib/env";
import {
  protectBeneficiaryAccountNumber,
} from "@/lib/beneficiaries/protection";
import { HePaidError } from "@/lib/hepaid/errors";
import {
  setHePaidProvider,
  type HePaidProvider,
} from "@/lib/hepaid/provider";
import type {
  HePaidBank,
  HePaidCreateTransferInput,
  HePaidResolvedBankAccount,
  HePaidTransfer,
  HePaidTransferPage,
} from "@/lib/hepaid/transfers";
import { setBackgroundTaskScheduler } from "@/lib/jobs/scheduler";
import {
  ensurePlatformAccounts,
  ensureUserSalaryAccount,
} from "@/lib/ledger/accounts";
import { getAccountBalance } from "@/lib/ledger/balances";
import { postLedgerTransaction } from "@/lib/ledger/posting";
import {
  initiateTransferForAllocation,
  processTransferWebhookEvent,
  reconcilePendingTransfers,
  reconcileTransfer,
} from "@/lib/transfers/service";
import { KycEligibilityError } from "@/lib/kyc/eligibility";
import { apiRequest, registerVerifiedUser } from "./helpers/auth";
import { createTestDb } from "./helpers/db";

const { db, client } = createTestDb();
const WEBHOOK_SECRET = env.HEPAID_WEBHOOK_SECRET;
const EMAIL_PREFIX = "transfer-service-test-";

const createdUserIds: string[] = [];
let scheduledTasks: Array<() => Promise<void>> = [];

function sign(rawBody: string, timestamp: number) {
  const signature = createHmac("sha256", WEBHOOK_SECRET)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

interface TransferFixture {
  userId: string;
  beneficiaryId: string;
  ruleId: string;
  executionId: string;
  allocationId: string;
  salaryLedgerAccountId: string;
  balanceMinor: number;
  allocatedMinor: number;
}

async function createTransferFixture(
  options: {
    kycApproved?: boolean;
    balanceMinor?: number;
    allocatedMinor?: number;
    accountName?: string | null;
    narration?: string | null;
    deletedBeneficiary?: boolean;
    allocationStatus?: (typeof schema.splitAllocations.$inferSelect)["status"];
    existingUserId?: string;
  } = {},
): Promise<TransferFixture> {
  const balanceMinor = options.balanceMinor ?? 1_000_000;
  const allocatedMinor = options.allocatedMinor ?? 200_000;
  const userId = options.existingUserId ?? randomUUID();
  const now = new Date();
  if (!options.existingUserId) {
    await db
      .insert(schema.users)
      .values({
        id: userId,
        email: `${EMAIL_PREFIX}${userId}@example.test`,
        firstName: "Transfer",
        lastName: "Tester",
        name: "Transfer Tester",
        emailVerified: true,
      })
      .returning();
  }
  createdUserIds.push(userId);

  const kycStatus = options.kycApproved === false ? "pending_review" : "approved";
  await db
    .insert(schema.userProfiles)
    .values({
      userId,
      countryCode: "NG",
      phone: "08012345678",
      phoneE164: "+2348012345678",
      kycStatus,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: schema.userProfiles.userId,
      set: {
        countryCode: "NG",
        phone: "08012345678",
        phoneE164: "+2348012345678",
        kycStatus,
        updatedAt: now,
      },
    });

  const platform = await ensurePlatformAccounts();
  const salary = await ensureUserSalaryAccount(userId);
  await postLedgerTransaction({
    reference: `sal:transfer-test:${randomUUID()}`,
    idempotencyKey: `sal:transfer-test:${randomUUID()}`,
    type: "salary_received",
    status: "succeeded",
    userId,
    amountMinor: balanceMinor,
    entries: [
      {
        accountId: platform.platform_cash.id,
        direction: "debit",
        amountMinor: balanceMinor,
      },
      {
        accountId: salary.id,
        direction: "credit",
        amountMinor: balanceMinor,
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
      accountName:
        options.accountName === undefined ? "ADA OBI" : options.accountName,
      narration:
        options.narration === undefined ? "Rent payment" : options.narration,
      resolvedAt: now,
      deletedAt: options.deletedBeneficiary ? now : null,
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
      value: allocatedMinor,
      priority: 1,
      status: "active",
      activatedAt: now,
    })
    .returning();

  const executionReference = `split:test:${randomUUID()}`;
  const [execution] = await db
    .insert(schema.splitExecutions)
    .values({
      userId,
      trigger: "manual",
      reference: executionReference,
      idempotencyKey: executionReference,
      currency: "NGN",
      sourceAmountMinor: balanceMinor,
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
      idempotencyRef: `alloc:test:${randomUUID()}`,
      ruleName: rule.name,
      destinationType: "beneficiary",
      destinationId: beneficiary.id,
      destinationName: beneficiary.name,
      method: "fixed",
      value: allocatedMinor,
      priority: 1,
      requestedMinor: allocatedMinor,
      availableBeforeMinor: balanceMinor,
      allocatedMinor,
      status: options.allocationStatus ?? "pending",
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return {
    userId,
    beneficiaryId: beneficiary.id,
    ruleId: rule.id,
    executionId: execution.id,
    allocationId: allocation.id,
    salaryLedgerAccountId: salary.id,
    balanceMinor,
    allocatedMinor,
  };
}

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
    fee: 5_000,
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
    listBanks?: (currency?: string) => Promise<HePaidBank[]> | HePaidBank[];
    resolve?: (
      input: { bankCode: string; accountNumber: string; currency?: string },
    ) => Promise<HePaidResolvedBankAccount> | HePaidResolvedBankAccount;
    create?: (
      input: HePaidCreateTransferInput,
      idempotencyKey: string,
    ) => Promise<HePaidTransfer> | HePaidTransfer;
    get?: (reference: string) => Promise<HePaidTransfer> | HePaidTransfer;
    listTransfers?: () => Promise<HePaidTransferPage> | HePaidTransferPage;
  } = {},
) {
  const calls = {
    listBanks: [] as Array<string | undefined>,
    resolve: [] as Array<{
      bankCode: string;
      accountNumber: string;
      currency?: string;
    }>,
    create: [] as Array<{
      input: HePaidCreateTransferInput;
      idempotencyKey: string;
    }>,
    get: [] as string[],
    listTransfers: 0,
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
    async verifyTransaction() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async listBanks(currency) {
      calls.listBanks.push(currency);
      if (handlers.listBanks) return handlers.listBanks(currency);
      return [{ code: "058", name: "GTBank", logoUrl: null }];
    },
    async resolveBankAccount(input) {
      calls.resolve.push(input);
      if (handlers.resolve) return handlers.resolve(input);
      return {
        bankCode: input.bankCode,
        accountNumber: input.accountNumber,
        accountName: "ADA OBI",
        bankName: "GTBank",
      };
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
      calls.listTransfers += 1;
      if (handlers.listTransfers) return handlers.listTransfers();
      return { items: [], page: 1, pageSize: 25, totalCount: 0 };
    },
  };
  return { provider, calls };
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

function transferEvent(
  type: "transfer.succeeded" | "transfer.failed" | "transfer.reversed",
  transfer: HePaidTransfer,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: `evt-${randomUUID()}`,
    type,
    createdAt: "2026-11-01T15:31:36+00:00",
    mode: "Test",
    data: transfer,
    ...overrides,
  };
}

async function runScheduledTasks() {
  const tasks = scheduledTasks;
  scheduledTasks = [];
  for (const task of tasks) {
    await task();
  }
}

async function cleanupFixtures() {
  await db.delete(schema.jobs);
  await db.delete(schema.webhookEvents);
  await db
    .delete(schema.auditLogs)
    .where(eq(schema.auditLogs.entityType, "transfer"));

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
    await db.delete(schema.transfers).where(inArray(schema.transfers.userId, ids));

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

beforeAll(async () => {
  // Reconcile scans every open transfer in the database. Other test files can
  // leave transfers behind, so start this file from a clean slate.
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
});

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

describe("beneficiary transfer service", () => {
  it("creates one pending transfer with a hold and settles it on webhook without double-paying", async () => {
    const fixture = await createTransferFixture();
    const { provider, calls } = makeProvider();
    setHePaidProvider(provider);

    const result = await initiateTransferForAllocation(fixture.allocationId);
    expect(result).toMatchObject({
      created: true,
      reconciled: false,
      retried: false,
      transfer: {
        allocationId: fixture.allocationId,
        beneficiaryId: fixture.beneficiaryId,
        provider: "hepaid",
        providerReference: `trf:${fixture.allocationId}`,
        status: "pending",
        amountMinor: fixture.allocatedMinor,
        feeMinor: 5_000,
        currency: "NGN",
        failureReason: null,
        bankCode: "058",
        accountNumberMasked: "••••••6789",
        accountName: "ADA OBI",
        attemptCount: 1,
      },
    });
    const transferId = result.transfer.id;

    expect(calls.create).toHaveLength(1);
    expect(calls.create[0].idempotencyKey).toBe(`trf:${fixture.allocationId}`);
    expect(calls.create[0].input).toMatchObject({
      reference: `trf:${fixture.allocationId}`,
      amount: fixture.allocatedMinor,
      currency: "NGN",
      recipient: {
        bankCode: "058",
        bankName: "Guaranty Trust Bank",
        accountNumber: "0123456789",
        accountName: "ADA OBI",
      },
      narration: "Rent payment",
      sourceWallet: null,
    });
    expect(calls.create[0].input.metadata).toMatchObject({
      allocationId: fixture.allocationId,
      transferId,
      beneficiaryId: fixture.beneficiaryId,
    });

    const [stored] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, transferId));
    expect(stored).toMatchObject({
      userId: fixture.userId,
      allocationId: fixture.allocationId,
      beneficiaryId: fixture.beneficiaryId,
      status: "pending",
      amountMinor: fixture.allocatedMinor,
      feeMinor: 5_000,
      attemptCount: 1,
      providerReference: `trf:${fixture.allocationId}`,
      idempotencyKey: `trf:${fixture.allocationId}`,
      accountNumberMasked: "••••••6789",
    });
    expect(stored.providerTransferId).toBeTruthy();

    const ledgerRows = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.userId, fixture.userId));
    expect(ledgerRows).toHaveLength(2);
    const transferLedger = ledgerRows.find(
      (row) => row.type === "beneficiary_transfer",
    );
    expect(transferLedger).toMatchObject({
      reference: `ltx:trf:${transferId}`,
      idempotencyKey: `ltx:trf:${transferId}`,
      status: "pending",
      userId: fixture.userId,
      amountMinor: fixture.allocatedMinor,
      splitAllocationId: fixture.allocationId,
      transferId,
      currency: "NGN",
    });
    const entries = await ledgerEntries(transferLedger!.id);
    expect(entries).toHaveLength(4);
    expect(entries).toEqual(
      expect.arrayContaining([
        {
          code: `user_salary:${fixture.userId}`,
          direction: "debit",
          amountMinor: fixture.allocatedMinor,
        },
        {
          code: "fee_expense",
          direction: "debit",
          amountMinor: 5_000,
        },
        {
          code: "beneficiary_payout",
          direction: "credit",
          amountMinor: fixture.allocatedMinor,
        },
        {
          code: "platform_cash",
          direction: "credit",
          amountMinor: 5_000,
        },
      ]),
    );

    const balance = await getAccountBalance(fixture.salaryLedgerAccountId);
    expect(balance).toMatchObject({
      postedBalanceMinor: fixture.balanceMinor,
      pendingHoldMinor: fixture.allocatedMinor,
      availableBalanceMinor: fixture.balanceMinor - fixture.allocatedMinor,
    });

    const [allocation] = await db
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.id, fixture.allocationId));
    expect(allocation).toMatchObject({
      status: "processing",
      transferId,
      ledgerTransactionId: transferLedger!.id,
    });

    // Calling initiation again is idempotent: no second transfer or provider call.
    const replay = await initiateTransferForAllocation(fixture.allocationId);
    expect(replay).toMatchObject({
      created: false,
      transfer: { id: transferId, status: "pending" },
    });
    expect(calls.create).toHaveLength(1);
    expect(await db.select().from(schema.transfers)).toHaveLength(1);

    // An event whose type and embedded status disagree is ignored.
    const mismatch = await processTransferWebhookEvent({
      type: "transfer.succeeded",
      data: {
        ...makeTransferDto(calls.create[0].input),
        status: "Processing",
        id: stored.providerTransferId!,
        fee: 5_000,
      },
    });
    expect(mismatch).toBe("ignored");
    const stillPending = await getAccountBalance(fixture.salaryLedgerAccountId);
    expect(stillPending.pendingHoldMinor).toBe(fixture.allocatedMinor);

    const succeededDto: HePaidTransfer = {
      ...makeTransferDto(calls.create[0].input),
      id: stored.providerTransferId!,
      status: "Succeeded",
      fee: 5_000,
      completedAt: "2026-11-01T16:02:10+00:00",
    };
    const event = transferEvent("transfer.succeeded", succeededDto);
    const response = await sendWebhook(event);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { received: true } });
    expect(scheduledTasks).toHaveLength(1);
    await runScheduledTasks();

    const [processedEvent] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.eventId, String(event.id)));
    expect(processedEvent).toMatchObject({
      status: "processed",
      attempts: 1,
      lastError: null,
    });

    const [succeeded] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, transferId));
    expect(succeeded).toMatchObject({
      status: "succeeded",
      failureReason: null,
      feeMinor: 5_000,
    });
    expect(succeeded.completedAt).toBeTruthy();

    const settledLedger = (
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.reference, `ltx:trf:${transferId}`))
    )[0];
    expect(settledLedger.status).toBe("succeeded");
    expect(settledLedger.postedAt).toBeTruthy();
    const settledBalance = await getAccountBalance(fixture.salaryLedgerAccountId);
    expect(settledBalance).toMatchObject({
      postedBalanceMinor: fixture.balanceMinor - fixture.allocatedMinor,
      pendingHoldMinor: 0,
      availableBalanceMinor: fixture.balanceMinor - fixture.allocatedMinor,
    });
    const [settledAllocation] = await db
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.id, fixture.allocationId));
    expect(settledAllocation).toMatchObject({
      status: "succeeded",
      reason: null,
    });

    // Same event id: duplicate no-op. New event id with same transfer: still no
    // second ledger entry or status change.
    const duplicate = await sendWebhook(event);
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({
      data: { received: true, duplicate: true },
    });
    expect(scheduledTasks).toHaveLength(0);

    const second = await sendWebhook(transferEvent("transfer.succeeded", succeededDto));
    expect(second.status).toBe(200);
    await runScheduledTasks();
    expect(
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.userId, fixture.userId)),
    ).toHaveLength(2);
    expect(await ledgerEntries(settledLedger.id)).toHaveLength(4);
    expect(
      await db
        .select()
        .from(schema.transfers)
        .where(eq(schema.transfers.id, transferId)),
    ).toHaveLength(1);
  });

  it("releases the hold and records the reason when the provider fails the transfer", async () => {
    const fixture = await createTransferFixture();
    const { provider, calls } = makeProvider();
    setHePaidProvider(provider);

    const created = await initiateTransferForAllocation(fixture.allocationId);
    const transferId = created.transfer.id;
    const [stored] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, transferId));

    const failedDto: HePaidTransfer = {
      ...makeTransferDto(calls.create[0].input),
      id: stored.providerTransferId!,
      status: "Failed",
      fee: 5_000,
      failureReason: "account_name_mismatch",
      completedAt: "2026-11-01T16:05:00+00:00",
    };
    expect(
      await processTransferWebhookEvent(
        transferEvent("transfer.failed", failedDto),
      ),
    ).toBe("processed");

    const [failed] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, transferId));
    expect(failed).toMatchObject({
      status: "failed",
      failureReason: "account_name_mismatch",
    });
    expect(failed.completedAt).toBeTruthy();

    const ledger = (
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.reference, `ltx:trf:${transferId}`))
    )[0];
    expect(ledger).toMatchObject({
      status: "failed",
      statusReason: "account_name_mismatch",
      postedAt: null,
    });
    expect(ledger.completedAt).toBeTruthy();

    const balance = await getAccountBalance(fixture.salaryLedgerAccountId);
    expect(balance).toMatchObject({
      postedBalanceMinor: fixture.balanceMinor,
      pendingHoldMinor: 0,
      availableBalanceMinor: fixture.balanceMinor,
    });
    const [allocation] = await db
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.id, fixture.allocationId));
    expect(allocation).toMatchObject({
      status: "failed",
      reason: "account_name_mismatch",
    });

    // A retry cannot create a second transfer or re-submit after failure.
    const replay = await initiateTransferForAllocation(fixture.allocationId);
    expect(replay).toMatchObject({
      created: false,
      transfer: { id: transferId, status: "failed" },
    });
    expect(calls.create).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.transfers)
        .where(eq(schema.transfers.userId, fixture.userId)),
    ).toHaveLength(1);

    // Duplicate failure webhook is a no-op.
    await processTransferWebhookEvent(transferEvent("transfer.failed", failedDto));
    expect(await ledgerEntries(ledger.id)).toHaveLength(4);
  });

  it("marks an immediately rejected provider transfer failed and releases funds", async () => {
    const fixture = await createTransferFixture();
    const { provider, calls } = makeProvider({
      create() {
        throw new HePaidError(
          "insufficient_balance",
          "Insufficient balance.",
          { status: 422, retryable: false },
        );
      },
    });
    setHePaidProvider(provider);

    const result = await initiateTransferForAllocation(fixture.allocationId);
    expect(result).toMatchObject({
      created: true,
      transfer: {
        status: "failed",
        failureReason: "insufficient_balance",
      },
    });
    const transferId = result.transfer.id;
    const ledger = (
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.reference, `ltx:trf:${transferId}`))
    )[0];
    expect(ledger.status).toBe("failed");
    const balance = await getAccountBalance(fixture.salaryLedgerAccountId);
    expect(balance).toMatchObject({
      postedBalanceMinor: fixture.balanceMinor,
      pendingHoldMinor: 0,
      availableBalanceMinor: fixture.balanceMinor,
    });
    const [allocation] = await db
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.id, fixture.allocationId));
    expect(allocation).toMatchObject({
      status: "failed",
      reason: "insufficient_balance",
    });
    expect(calls.create).toHaveLength(1);
  });

  it("queries the provider after a timeout and reconciles to succeeded without creating another transfer", async () => {
    const fixture = await createTransferFixture();
    let createdInput: HePaidCreateTransferInput | null = null;
    const { provider, calls } = makeProvider({
      create(input) {
        createdInput = input;
        throw new HePaidError("timeout", "HePaid request timed out.", {
          retryable: true,
        });
      },
      get(reference) {
        if (!createdInput) {
          throw new HePaidError("not_found", "Not found.", { status: 404 });
        }
        return makeTransferDto(createdInput, {
          id: "provider-timeout-id",
          reference,
          status: "Succeeded",
          fee: 5_000,
          completedAt: "2026-11-01T16:02:10+00:00",
        });
      },
    });
    setHePaidProvider(provider);

    const result = await initiateTransferForAllocation(fixture.allocationId);
    expect(result).toMatchObject({
      created: true,
      transfer: {
        status: "uncertain",
        failureReason: "timeout",
        attemptCount: 1,
      },
    });
    expect(calls.create).toHaveLength(1);
    expect(calls.get).toHaveLength(0);
    const transferId = result.transfer.id;
    expect(
      await db
        .select()
        .from(schema.transfers)
        .where(eq(schema.transfers.userId, fixture.userId)),
    ).toHaveLength(1);

    const reconciled = await reconcileTransfer(transferId, { provider });
    expect(reconciled).toMatchObject({
      reconciled: true,
      retried: false,
      outcome: "updated",
      transfer: {
        id: transferId,
        status: "succeeded",
        failureReason: null,
        attemptCount: 1,
      },
    });
    expect(calls.get).toEqual([`trf:${fixture.allocationId}`]);
    expect(calls.create).toHaveLength(1);

    const [stored] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, transferId));
    expect(stored.providerTransferId).toBe("provider-timeout-id");
    expect(stored.feeMinor).toBe(5_000);

    const ledger = (
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.reference, `ltx:trf:${transferId}`))
    )[0];
    expect(ledger.status).toBe("succeeded");
    const balance = await getAccountBalance(fixture.salaryLedgerAccountId);
    expect(balance).toMatchObject({
      postedBalanceMinor: fixture.balanceMinor - fixture.allocatedMinor,
      pendingHoldMinor: 0,
      availableBalanceMinor: fixture.balanceMinor - fixture.allocatedMinor,
    });

    const replay = await reconcileTransfer(transferId, { provider });
    expect(replay).toMatchObject({ reconciled: false, outcome: "unchanged" });
    expect(calls.get).toHaveLength(1);
  });

  it("re-submits an uncertain transfer with the same key only after the provider reports not_found", async () => {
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
          id: "provider-retry-id",
          status: "Pending",
          fee: 5_000,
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
    const transferId = first.transfer.id;

    const retry = await initiateTransferForAllocation(fixture.allocationId);
    expect(retry).toMatchObject({
      created: false,
      retried: true,
      transfer: {
        id: transferId,
        status: "pending",
        failureReason: null,
        attemptCount: 2,
      },
    });
    expect(calls.get).toEqual([`trf:${fixture.allocationId}`]);
    expect(calls.create).toHaveLength(2);
    expect(calls.create[0].idempotencyKey).toBe(
      calls.create[1].idempotencyKey,
    );
    expect(calls.create[0].input.reference).toBe(
      calls.create[1].input.reference,
    );
    expect(
      await db
        .select()
        .from(schema.transfers)
        .where(eq(schema.transfers.userId, fixture.userId)),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(
          and(
            eq(schema.ledgerTransactions.userId, fixture.userId),
            eq(schema.ledgerTransactions.type, "beneficiary_transfer"),
          ),
        ),
    ).toHaveLength(1);
  });

  it("posts one reversal ledger transaction when the bank returns a succeeded transfer", async () => {
    const fixture = await createTransferFixture();
    const { provider, calls } = makeProvider({
      create(input) {
        return makeTransferDto(input, {
          id: "provider-succeeded-id",
          status: "Succeeded",
          fee: 5_000,
          completedAt: "2026-11-01T16:02:10+00:00",
        });
      },
    });
    setHePaidProvider(provider);

    const created = await initiateTransferForAllocation(fixture.allocationId);
    expect(created.transfer).toMatchObject({
      status: "succeeded",
      failureReason: null,
    });
    const transferId = created.transfer.id;
    const original = (
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.reference, `ltx:trf:${transferId}`))
    )[0];
    expect(original.status).toBe("succeeded");
    expect(await ledgerEntries(original.id)).toHaveLength(4);

    const reversedDto: HePaidTransfer = {
      ...makeTransferDto(calls.create[0].input),
      id: "provider-succeeded-id",
      status: "Reversed",
      fee: 5_000,
      failureReason: "bank_returned_transfer",
      completedAt: "2026-11-01T17:00:00+00:00",
    };
    expect(
      await processTransferWebhookEvent(
        transferEvent("transfer.reversed", reversedDto),
      ),
    ).toBe("processed");

    const [reversed] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, transferId));
    expect(reversed).toMatchObject({
      status: "reversed",
      failureReason: "bank_returned_transfer",
    });

    const [originalAfter] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.id, original.id));
    expect(originalAfter.status).toBe("reversed");
    expect(originalAfter.reversedAt).toBeTruthy();

    const reversal = (
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(
          eq(schema.ledgerTransactions.reference, `rev:trf:${transferId}`),
        )
    )[0];
    expect(reversal).toMatchObject({
      idempotencyKey: `rev:trf:${transferId}`,
      type: "reversal",
      status: "succeeded",
      reversesTransactionId: original.id,
      transferId,
      amountMinor: fixture.allocatedMinor,
    });
    const reversalEntries = await ledgerEntries(reversal.id);
    expect(reversalEntries).toHaveLength(4);
    expect(reversalEntries).toEqual(
      expect.arrayContaining([
        {
          code: `user_salary:${fixture.userId}`,
          direction: "credit",
          amountMinor: fixture.allocatedMinor,
        },
        {
          code: "fee_expense",
          direction: "credit",
          amountMinor: 5_000,
        },
        {
          code: "beneficiary_payout",
          direction: "debit",
          amountMinor: fixture.allocatedMinor,
        },
        {
          code: "platform_cash",
          direction: "debit",
          amountMinor: 5_000,
        },
      ]),
    );

    const balance = await getAccountBalance(fixture.salaryLedgerAccountId);
    expect(balance).toMatchObject({
      postedBalanceMinor: fixture.balanceMinor,
      pendingHoldMinor: 0,
      availableBalanceMinor: fixture.balanceMinor,
    });
    const [allocation] = await db
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.id, fixture.allocationId));
    expect(allocation).toMatchObject({
      status: "reversed",
      reason: "bank_returned_transfer",
    });

    // Duplicate and new-id reversal events never create a second reversal.
    await processTransferWebhookEvent(
      transferEvent("transfer.reversed", reversedDto),
    );
    await processTransferWebhookEvent(
      transferEvent("transfer.reversed", reversedDto),
    );
    expect(
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(
          eq(schema.ledgerTransactions.reference, `rev:trf:${transferId}`),
        ),
    ).toHaveLength(1);
    expect(await ledgerEntries(original.id)).toHaveLength(4);
    const finalBalance = await getAccountBalance(fixture.salaryLedgerAccountId);
    expect(finalBalance.availableBalanceMinor).toBe(fixture.balanceMinor);
  });

  it("enforces KYC, available funds, allocation state and beneficiary ownership before transfer", async () => {
    const unverified = await createTransferFixture({ kycApproved: false });
    const { provider, calls } = makeProvider();
    setHePaidProvider(provider);
    await expect(
      initiateTransferForAllocation(unverified.allocationId),
    ).rejects.toBeInstanceOf(KycEligibilityError);
    expect(calls.create).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.transfers)
        .where(eq(schema.transfers.userId, unverified.userId)),
    ).toHaveLength(0);

    const poor = await createTransferFixture({
      balanceMinor: 100_000,
      allocatedMinor: 200_000,
    });
    await expect(
      initiateTransferForAllocation(poor.allocationId),
    ).rejects.toMatchObject({
      name: "TransferError",
      status: 409,
      code: "INSUFFICIENT_FUNDS",
    });
    expect(calls.create).toHaveLength(0);

    const deleted = await createTransferFixture({ deletedBeneficiary: true });
    await expect(
      initiateTransferForAllocation(deleted.allocationId),
    ).rejects.toMatchObject({
      name: "TransferError",
      status: 409,
      code: "BENEFICIARY_UNAVAILABLE",
    });

    const skipped = await createTransferFixture({
      allocationStatus: "skipped",
    });
    await expect(
      initiateTransferForAllocation(skipped.allocationId),
    ).rejects.toMatchObject({
      name: "TransferError",
      status: 409,
      code: "ALLOCATION_SKIPPED",
    });

    const wrongUser = await createTransferFixture();
    await expect(
      initiateTransferForAllocation(wrongUser.allocationId, {
        userId: randomUUID(),
      }),
    ).rejects.toMatchObject({
      name: "TransferError",
      status: 404,
      code: "NOT_FOUND",
    });
    await expect(
      initiateTransferForAllocation(randomUUID()),
    ).rejects.toMatchObject({
      name: "TransferError",
      status: 404,
      code: "NOT_FOUND",
    });
  });

  it("resolves the account name at transfer time when the beneficiary has none", async () => {
    const fixture = await createTransferFixture({ accountName: null });
    const { provider, calls } = makeProvider({
      resolve(input) {
        return {
          bankCode: input.bankCode,
          accountNumber: input.accountNumber,
          accountName: "ADA OBI RESOLVED",
          bankName: "GTBank",
        };
      },
    });
    setHePaidProvider(provider);

    const result = await initiateTransferForAllocation(fixture.allocationId);
    expect(result.transfer.accountName).toBe("ADA OBI RESOLVED");
    expect(calls.resolve).toHaveLength(1);
    expect(calls.resolve[0]).toMatchObject({
      bankCode: "058",
      accountNumber: "0123456789",
      currency: "NGN",
    });
    expect(calls.create[0].input.recipient.accountName).toBe(
      "ADA OBI RESOLVED",
    );
  });

  it("reconciles a batch of uncertain transfers and retries missing ones", async () => {
    const first = await createTransferFixture();
    const second = await createTransferFixture();
    let secondAttempts = 0;
    const { provider, calls } = makeProvider({
      create(input) {
        if (input.reference === `trf:${first.allocationId}`) {
          throw new HePaidError("timeout", "Timed out.", { retryable: true });
        }
        secondAttempts += 1;
        if (secondAttempts === 1) {
          throw new HePaidError("gateway_unavailable", "Unavailable.", {
            retryable: true,
          });
        }
        return makeTransferDto(input, {
          id: "provider-batch-id",
          status: "Pending",
          fee: 0,
        });
      },
      get(reference) {
        if (reference === `trf:${first.allocationId}`) {
          return makeTransferDto(
            {
              reference,
              amount: first.allocatedMinor,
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
            { id: "provider-batch-first", status: "Failed", fee: 0, failureReason: "gateway_refused" },
          );
        }
        throw new HePaidError("not_found", "Not found.", { status: 404 });
      },
    });
    setHePaidProvider(provider);

    const firstResult = await initiateTransferForAllocation(first.allocationId);
    const secondResult = await initiateTransferForAllocation(second.allocationId);
    expect(firstResult.transfer.status).toBe("uncertain");
    expect(secondResult.transfer.status).toBe("uncertain");

    const reconciled = await reconcilePendingTransfers({ provider });
    expect(reconciled).toMatchObject({
      scanned: 2,
      updated: 1,
      retried: 1,
      errors: 0,
    });
    const [firstAfter] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, firstResult.transfer.id));
    expect(firstAfter.status).toBe("failed");
    const [secondAfter] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, secondResult.transfer.id));
    expect(secondAfter).toMatchObject({
      status: "pending",
      attemptCount: 2,
    });
    expect(calls.create).toHaveLength(3);
    expect(
      await db
        .select()
        .from(schema.transfers)
        .where(eq(schema.transfers.userId, second.userId)),
    ).toHaveLength(1);
  });

  it("reserves a pending hold while a timed-out transfer is uncertain and accounts the late fee once", async () => {
    const fixture = await createTransferFixture();
    let createdInput: HePaidCreateTransferInput | null = null;
    const { provider, calls } = makeProvider({
      create(input) {
        createdInput = input;
        throw new HePaidError("timeout", "HePaid request timed out.", {
          retryable: true,
        });
      },
      get(reference) {
        if (!createdInput) {
          throw new HePaidError("not_found", "Not found.", { status: 404 });
        }
        return makeTransferDto(createdInput, {
          id: "provider-uncertain-id",
          reference,
          status: "Succeeded",
          fee: 5_000,
          completedAt: "2026-11-01T16:02:10+00:00",
        });
      },
    });
    setHePaidProvider(provider);

    const result = await initiateTransferForAllocation(fixture.allocationId);
    expect(result.transfer.status).toBe("uncertain");
    const transferId = result.transfer.id;

    const uncertainBalance = await getAccountBalance(
      fixture.salaryLedgerAccountId,
    );
    expect(uncertainBalance).toMatchObject({
      postedBalanceMinor: fixture.balanceMinor,
      pendingHoldMinor: fixture.allocatedMinor,
      availableBalanceMinor: fixture.balanceMinor - fixture.allocatedMinor,
    });
    const [holdLedger] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.reference, `ltx:trf:${transferId}`));
    expect(holdLedger.status).toBe("pending");
    expect(await ledgerEntries(holdLedger.id)).toHaveLength(2);

    const reconciled = await reconcileTransfer(transferId, { provider });
    expect(reconciled.transfer).toMatchObject({
      status: "succeeded",
      feeMinor: 5_000,
    });
    const [settled] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.reference, `ltx:trf:${transferId}`));
    expect(settled.status).toBe("succeeded");
    expect(await ledgerEntries(settled.id)).toHaveLength(2);
    const feeLedger = (
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(
          eq(schema.ledgerTransactions.reference, `ltx:trf-fee:${transferId}`),
        )
    )[0];
    expect(feeLedger).toMatchObject({
      type: "fee",
      status: "succeeded",
      amountMinor: 5_000,
      transferId,
    });
    expect(await ledgerEntries(feeLedger.id)).toEqual(
      expect.arrayContaining([
        { code: "fee_expense", direction: "debit", amountMinor: 5_000 },
        { code: "platform_cash", direction: "credit", amountMinor: 5_000 },
      ]),
    );
    const settledBalance = await getAccountBalance(
      fixture.salaryLedgerAccountId,
    );
    expect(settledBalance).toMatchObject({
      postedBalanceMinor: fixture.balanceMinor - fixture.allocatedMinor,
      pendingHoldMinor: 0,
      availableBalanceMinor: fixture.balanceMinor - fixture.allocatedMinor,
    });
    expect(calls.create).toHaveLength(1);

    await reconcileTransfer(transferId, { provider });
    expect(
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(
          eq(schema.ledgerTransactions.reference, `ltx:trf-fee:${transferId}`),
        ),
    ).toHaveLength(1);
  });

  it("lists banks and resolves accounts through authenticated API endpoints", async () => {
    const { provider, calls } = makeProvider({
      listBanks(currency) {
        return [
          {
            code: "058",
            name: currency === "USD" ? "USD Bank" : "GTBank",
            logoUrl: null,
          },
        ];
      },
      resolve(input) {
        return {
          bankCode: input.bankCode,
          accountNumber: input.accountNumber,
          accountName: "ADA OBI",
          bankName: "GTBank",
        };
      },
    });
    setHePaidProvider(provider);

    const unauthBanks = await banksGET(apiRequest("/api/v1/banks"));
    expect(unauthBanks.status).toBe(401);
    const unauthResolve = await resolveBankGET(
      apiRequest("/api/v1/banks/resolve?bankCode=058&accountNumber=0123456789"),
    );
    expect(unauthResolve.status).toBe(401);
    expect(calls.listBanks).toHaveLength(0);
    expect(calls.resolve).toHaveLength(0);

    const user = await registerVerifiedUser(db, {
      firstName: "Bank",
      lastName: "Tester",
    });
    createdUserIds.push(user.user.id);

    const banksRes = await banksGET(
      apiRequest("/api/v1/banks?currency=usd", { cookies: user.cookie }),
    );
    expect(banksRes.status).toBe(200);
    expect(await banksRes.json()).toEqual({
      data: { banks: [{ code: "058", name: "USD Bank", logoUrl: null }] },
    });
    expect(calls.listBanks).toEqual(["USD"]);

    const defaultBanksRes = await banksGET(
      apiRequest("/api/v1/banks", { cookies: user.cookie }),
    );
    expect(defaultBanksRes.status).toBe(200);
    expect(calls.listBanks).toEqual(["USD", "NGN"]);

    const invalidCurrencyRes = await banksGET(
      apiRequest("/api/v1/banks?currency=US", { cookies: user.cookie }),
    );
    expect(invalidCurrencyRes.status).toBe(400);
    expect(await invalidCurrencyRes.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fields: { currency: expect.any(String) },
      },
    });
    expect(calls.listBanks).toHaveLength(2);

    const resolveRes = await resolveBankGET(
      apiRequest(
        "/api/v1/banks/resolve?bankCode=058&accountNumber=0123456789",
        { cookies: user.cookie },
      ),
    );
    expect(resolveRes.status).toBe(200);
    const resolveBody = await resolveRes.json();
    expect(resolveBody).toEqual({
      data: {
        account: {
          bankCode: "058",
          bankName: "GTBank",
          accountName: "ADA OBI",
          accountNumberMasked: "••••••6789",
        },
      },
    });
    expect(JSON.stringify(resolveBody)).not.toContain("0123456789");
    expect(calls.resolve).toEqual([
      { currency: "NGN", bankCode: "058", accountNumber: "0123456789" },
    ]);

    const badAccountRes = await resolveBankGET(
      apiRequest("/api/v1/banks/resolve?bankCode=058&accountNumber=123", {
        cookies: user.cookie,
      }),
    );
    expect(badAccountRes.status).toBe(400);
    expect(await badAccountRes.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fields: { accountNumber: expect.any(String) },
      },
    });

    const badBankRes = await resolveBankGET(
      apiRequest("/api/v1/banks/resolve?bankCode=&accountNumber=0123456789", {
        cookies: user.cookie,
      }),
    );
    expect(badBankRes.status).toBe(400);
    expect(await badBankRes.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fields: { bankCode: expect.any(String) },
      },
    });
    expect(calls.resolve).toHaveLength(1);
  });

  it("maps bank and account resolution provider errors to safe API responses", async () => {
    const user = await registerVerifiedUser(db);
    createdUserIds.push(user.user.id);

    const cases: Array<{
      error: HePaidError;
      bankStatus: number;
      bankCode: string;
      resolveStatus: number;
      resolveCode: string;
    }> = [
      {
        error: new HePaidError("not_configured", "Not configured."),
        bankStatus: 503,
        bankCode: "BANK_LIST_UNAVAILABLE",
        resolveStatus: 503,
        resolveCode: "ACCOUNT_RESOLUTION_UNAVAILABLE",
      },
      {
        error: new HePaidError("timeout", "Timed out.", {
          retryable: true,
          retryAfterSeconds: 7,
        }),
        bankStatus: 503,
        bankCode: "BANK_LIST_UNAVAILABLE",
        resolveStatus: 503,
        resolveCode: "ACCOUNT_RESOLUTION_UNAVAILABLE",
      },
      {
        error: new HePaidError("invalid_recipient", "Bad account.", {
          status: 422,
        }),
        bankStatus: 502,
        bankCode: "BANK_LIST_PROVIDER_ERROR",
        resolveStatus: 422,
        resolveCode: "ACCOUNT_RESOLUTION_FAILED",
      },
    ];

    for (const item of cases) {
      const { provider } = makeProvider({
        listBanks() {
          throw item.error;
        },
        resolve() {
          throw item.error;
        },
      });
      setHePaidProvider(provider);

      const banksRes = await banksGET(
        apiRequest("/api/v1/banks", { cookies: user.cookie }),
      );
      expect(banksRes.status).toBe(item.bankStatus);
      expect((await banksRes.json()).error.code).toBe(item.bankCode);
      if (item.error.retryAfterSeconds) {
        expect(banksRes.headers.get("Retry-After")).toBe("7");
      }

      const resolveRes = await resolveBankGET(
        apiRequest(
          "/api/v1/banks/resolve?bankCode=058&accountNumber=0123456789",
          { cookies: user.cookie },
        ),
      );
      expect(resolveRes.status).toBe(item.resolveStatus);
      const body = await resolveRes.json();
      expect(body.error.code).toBe(item.resolveCode);
      expect(JSON.stringify(body)).not.toContain("Bad account.");
      if (item.error.retryAfterSeconds) {
        expect(resolveRes.headers.get("Retry-After")).toBe("7");
      }
    }
  });

  it("creates transfers through the authenticated API with validation, KYC and ownership guards", async () => {
    const unauth = await transfersPOST(
      apiRequest("/api/v1/transfers", {
        method: "POST",
        body: { allocationId: randomUUID() },
      }),
    );
    expect(unauth.status).toBe(401);

    const user = await registerVerifiedUser(db);
    createdUserIds.push(user.user.id);
    const { provider, calls } = makeProvider();
    setHePaidProvider(provider);

    const invalidJson = await transfersPOST(
      apiRequest("/api/v1/transfers", {
        method: "POST",
        rawBody: "{",
        cookies: user.cookie,
      }),
    );
    expect(invalidJson.status).toBe(400);
    expect((await invalidJson.json()).error.code).toBe("INVALID_JSON");

    const invalidBody = await transfersPOST(
      apiRequest("/api/v1/transfers", {
        method: "POST",
        body: { allocationId: "not-a-uuid" },
        cookies: user.cookie,
      }),
    );
    expect(invalidBody.status).toBe(400);
    expect(await invalidBody.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fields: { allocationId: expect.any(String) },
      },
    });

    const blocked = await createTransferFixture({
      existingUserId: user.user.id,
      kycApproved: false,
    });
    const kycRes = await transfersPOST(
      apiRequest("/api/v1/transfers", {
        method: "POST",
        body: { allocationId: blocked.allocationId },
        cookies: user.cookie,
      }),
    );
    expect(kycRes.status).toBe(403);
    expect(await kycRes.json()).toMatchObject({
      error: {
        code: "KYC_NOT_APPROVED",
        details: { kycStatus: "pending_review" },
      },
    });
    expect(calls.create).toHaveLength(0);

    const fixture = await createTransferFixture({
      existingUserId: user.user.id,
    });
    const [beneficiaryRow] = await db
      .select()
      .from(schema.beneficiaries)
      .where(eq(schema.beneficiaries.id, fixture.beneficiaryId));
    const createdRes = await transfersPOST(
      apiRequest("/api/v1/transfers", {
        method: "POST",
        body: { allocationId: fixture.allocationId },
        cookies: user.cookie,
      }),
    );
    expect(createdRes.status).toBe(201);
    const createdBody = await createdRes.json();
    expect(createdBody.data.transfer).toMatchObject({
      allocationId: fixture.allocationId,
      beneficiaryId: fixture.beneficiaryId,
      providerReference: `trf:${fixture.allocationId}`,
      status: "pending",
      amountMinor: fixture.allocatedMinor,
      feeMinor: 5_000,
      accountNumberMasked: "••••••6789",
    });
    expect(JSON.stringify(createdBody)).not.toContain("0123456789");
    expect(JSON.stringify(createdBody)).not.toContain(
      beneficiaryRow.accountNumberEncrypted,
    );

    const replayRes = await transfersPOST(
      apiRequest("/api/v1/transfers", {
        method: "POST",
        body: { allocationId: fixture.allocationId },
        cookies: user.cookie,
      }),
    );
    expect(replayRes.status).toBe(200);
    expect((await replayRes.json()).data.transfer.id).toBe(
      createdBody.data.transfer.id,
    );
    expect(calls.create).toHaveLength(1);

    const unknownRes = await transfersPOST(
      apiRequest("/api/v1/transfers", {
        method: "POST",
        body: { allocationId: randomUUID() },
        cookies: user.cookie,
      }),
    );
    expect(unknownRes.status).toBe(404);
    expect((await unknownRes.json()).error.code).toBe("NOT_FOUND");

    const otherUser = await registerVerifiedUser(db);
    createdUserIds.push(otherUser.user.id);
    const foreignRes = await transfersPOST(
      apiRequest("/api/v1/transfers", {
        method: "POST",
        body: { allocationId: fixture.allocationId },
        cookies: otherUser.cookie,
      }),
    );
    expect(foreignRes.status).toBe(404);

    const poorUser = await registerVerifiedUser(db);
    createdUserIds.push(poorUser.user.id);
    const poor = await createTransferFixture({
      existingUserId: poorUser.user.id,
      balanceMinor: 50_000,
      allocatedMinor: 200_000,
    });
    const poorRes = await transfersPOST(
      apiRequest("/api/v1/transfers", {
        method: "POST",
        body: { allocationId: poor.allocationId },
        cookies: poorUser.cookie,
      }),
    );
    expect(poorRes.status).toBe(409);
    expect((await poorRes.json()).error.code).toBe("INSUFFICIENT_FUNDS");
  });
});
