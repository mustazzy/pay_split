import { createHmac, randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { GET as cronReconcileGET } from "@/app/api/cron/reconcile/route";
import {
  GET as salaryAccountGET,
  POST as salaryAccountPOST,
} from "@/app/api/v1/salary-account/route";
import { POST as moveToSalaryPOST } from "@/app/api/v1/wallets/[id]/move-to-salary/route";
import { POST as hePaidWebhookPOST } from "@/app/api/webhooks/hepaid/route";
import { protectBeneficiaryAccountNumber } from "@/lib/beneficiaries/protection";
import { encryptIdentifier } from "@/lib/crypto/encryption";
import * as schema from "@/lib/db/schema";
import { env } from "@/lib/env";
import { HePaidError } from "@/lib/hepaid/errors";
import { setHePaidProvider } from "@/lib/hepaid/provider";
import type { HePaidTransaction } from "@/lib/hepaid/transactions";
import type {
  HePaidCreateTransferInput,
  HePaidTransfer,
} from "@/lib/hepaid/transfers";
import { setBackgroundTaskScheduler } from "@/lib/jobs/scheduler";
import {
  ensurePlatformAccounts,
  ensureUserSalaryAccount,
  ensureWalletAccount,
} from "@/lib/ledger/accounts";
import { getAccountBalance } from "@/lib/ledger/balances";
import { postLedgerTransaction } from "@/lib/ledger/posting";
import { recordSalaryCredit } from "@/lib/salary-payments/service";
import {
  initiateTransferForAllocation,
  reconcileTransfer,
} from "@/lib/transfers/service";
import {
  apiRequest,
  registerVerifiedUser,
  type VerifiedUser,
} from "./helpers/auth";
import { createTestDb } from "./helpers/db";
import {
  activeVirtualAccount,
  createStubHePaidProvider,
  pendingTransferDto,
} from "./stubs/hepaid-provider";

/**
 * Consolidated Phase 3 acceptance suite. Everything the payments backend does
 * runs through one stubbed HePaid provider so every provider call is recorded
 * and can be made pending/failed/timed-out deterministically.
 */
const { db, client } = createTestDb();
const WEBHOOK_SECRET = env.HEPAID_WEBHOOK_SECRET;
const BVN = "22222222222";
const originalWalletToSalaryEnabled = env.WALLET_TO_SALARY_ENABLED;

const createdUserIds = new Set<string>();
let scheduledTasks: Array<() => Promise<void>> = [];

function sign(rawBody: string, timestamp: number, secret = WEBHOOK_SECRET) {
  const signature = createHmac("sha256", secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

async function sendWebhook(
  event: Record<string, unknown>,
  options: {
    timestamp?: number;
    secret?: string;
    signature?: string | null;
  } = {},
) {
  const rawBody = JSON.stringify(event);
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
  const headers = new Headers({ "content-type": "application/json" });
  const signature =
    options.signature === null
      ? null
      : (options.signature ??
        sign(rawBody, timestamp, options.secret ?? WEBHOOK_SECRET));
  if (signature) headers.set("hepaid-signature", signature);
  headers.set("hepaid-event-id", String(event.id));
  headers.set("hepaid-event-type", String(event.type));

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

async function approveUser(user: VerifiedUser) {
  const now = new Date();
  await db
    .insert(schema.userProfiles)
    .values({
      userId: user.user.id,
      countryCode: "NG",
      phone: "08012345678",
      phoneE164: "+2348012345678",
      kycStatus: "approved",
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: schema.userProfiles.userId,
      set: {
        countryCode: "NG",
        phone: "08012345678",
        phoneE164: "+2348012345678",
        kycStatus: "approved",
        updatedAt: now,
      },
    });

  await db.insert(schema.kycVerifications).values({
    userId: user.user.id,
    provider: "dojah",
    providerReference: `kyc-${randomUUID()}`,
    idType: "bvn",
    idLast4: BVN.slice(-4),
    encryptedIdentifier: encryptIdentifier(BVN),
    status: "approved",
    livenessStatus: "passed",
    submittedAt: now,
    approvedAt: now,
  });
}

async function createApprovedUser(
  options: { firstName?: string; lastName?: string; approved?: boolean } = {},
): Promise<VerifiedUser> {
  const user = await registerVerifiedUser(db, {
    firstName: options.firstName ?? "Ada",
    lastName: options.lastName ?? "Lovelace",
  });
  createdUserIds.add(user.user.id);
  if (options.approved !== false) {
    await approveUser(user);
  }
  return user;
}

function provisionSalaryAccount(user: VerifiedUser) {
  return salaryAccountPOST(
    apiRequest("/api/v1/salary-account", {
      method: "POST",
      cookies: user.cookie,
    }),
  );
}

function getSalaryAccount(user: VerifiedUser, query = "") {
  return salaryAccountGET(
    apiRequest(`/api/v1/salary-account${query}`, { cookies: user.cookie }),
  );
}

async function loadSalaryAccountRow(userId: string) {
  const [row] = await db
    .select()
    .from(schema.salaryAccounts)
    .where(eq(schema.salaryAccounts.userId, userId));
  expect(row).toBeTruthy();
  return row;
}

async function provisionActiveSalaryAccount(user: VerifiedUser) {
  const response = await provisionSalaryAccount(user);
  expect(response.status).toBe(201);
  return loadSalaryAccountRow(user.user.id);
}

function makeTransaction(
  account: { providerAccountId: string | null },
  overrides: Partial<HePaidTransaction> = {},
): HePaidTransaction {
  return {
    id: `txn-${randomUUID()}`,
    reference: `va-credit-${randomUUID()}`,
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
        accountName: account.accountName ?? "Salary Tester",
        accounts: [],
      },
    },
  };
}

function transferEvent(
  type: "transfer.succeeded" | "transfer.failed" | "transfer.reversed",
  transfer: HePaidTransfer,
) {
  return {
    id: `evt-${randomUUID()}`,
    type,
    createdAt: "2026-11-01T15:31:36+00:00",
    mode: "Test",
    data: transfer,
  };
}

async function createTransferFixture() {
  const user = await createApprovedUser({
    firstName: "Transfer",
    lastName: "Tester",
  });
  const userId = user.user.id;
  const now = new Date();
  const platform = await ensurePlatformAccounts();
  const salary = await ensureUserSalaryAccount(userId);

  await postLedgerTransaction({
    reference: `sal:phase3:${randomUUID()}`,
    idempotencyKey: `sal:phase3:${randomUUID()}`,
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
  const executionReference = `split:phase3:${randomUUID()}`;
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
      idempotencyRef: `alloc:phase3:${randomUUID()}`,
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

  return {
    userId,
    beneficiaryId: beneficiary.id,
    executionId: execution.id,
    allocationId: allocation.id,
    salaryLedgerAccountId: salary.id,
  };
}

function moveRequest(
  walletId: string,
  options: { cookie: string; key: string; body: unknown },
) {
  return moveToSalaryPOST(
    apiRequest(`/api/v1/wallets/${walletId}/move-to-salary`, {
      method: "POST",
      body: options.body,
      cookies: options.cookie,
      headers: { "idempotency-key": options.key },
    }),
    { params: Promise.resolve({ id: walletId }) },
  );
}

async function cleanupFixtures() {
  await db.delete(schema.jobs);
  await db.delete(schema.webhookEvents);
  await db.delete(schema.auditLogs);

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
    await db
      .delete(schema.transfers)
      .where(inArray(schema.transfers.userId, ids));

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
  scheduledTasks = [];
  setBackgroundTaskScheduler((task) => {
    scheduledTasks.push(task);
  });
  env.WALLET_TO_SALARY_ENABLED = true;
  await db.delete(schema.jobs);
  await db.delete(schema.webhookEvents);
});

afterEach(async () => {
  setBackgroundTaskScheduler(null);
  setHePaidProvider(null);
  env.WALLET_TO_SALARY_ENABLED = originalWalletToSalaryEnabled;
  await cleanupFixtures();
  createdUserIds.clear();
});

afterAll(async () => {
  setBackgroundTaskScheduler(null);
  setHePaidProvider(null);
  env.WALLET_TO_SALARY_ENABLED = originalWalletToSalaryEnabled;
  await cleanupFixtures();
  await client.end({ timeout: 5 });
});

describe("Phase 3 acceptance — stubbed HePaid", () => {
  it("blocks unapproved users and provisions a new active salary account once", async () => {
    const user = await createApprovedUser({ approved: false });
    const stub = createStubHePaidProvider();
    setHePaidProvider(stub.provider);

    const blocked = await provisionSalaryAccount(user);
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).error.code).toBe("KYC_NOT_APPROVED");
    expect(stub.calls.createVirtualAccount).toHaveLength(0);

    await approveUser(user);

    const created = await provisionSalaryAccount(user);
    expect(created.status).toBe(201);
    const account = (await created.json()).data.salaryAccount;
    expect(account).toMatchObject({
      status: "active",
      statusLabel: "Ready",
      currency: "NGN",
      bankCode: "50515",
      bankName: "Moniepoint Microfinance Bank",
      accountNumber: "6254727989",
      failureReason: null,
    });
    expect(account.id).toBeTruthy();
    expect(account.provisionedAt).toBeTruthy();

    const repeated = await provisionSalaryAccount(user);
    expect(repeated.status).toBe(200);
    const same = (await repeated.json()).data.salaryAccount;
    expect(same).toMatchObject({
      id: account.id,
      status: "active",
      accountNumber: account.accountNumber,
    });

    expect(stub.calls.createVirtualAccount).toHaveLength(1);
    expect(stub.calls.createVirtualAccount[0].input.reference).toBe(
      `salary_${user.user.id}`,
    );
    expect(stub.calls.getVirtualAccount).toHaveLength(0);
    const rows = await db
      .select()
      .from(schema.salaryAccounts)
      .where(eq(schema.salaryAccounts.userId, user.user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("active");
  });

  it("keeps pending salary accounts and refreshes them to active", async () => {
    const user = await createApprovedUser();
    let remoteStatus: "Pending" | "Active" = "Pending";
    const stub = createStubHePaidProvider({
      createVirtualAccount: async (input) =>
        remoteStatus === "Pending"
          ? activeVirtualAccount(input, {
              status: "Pending",
              accounts: [],
              accountName: null,
            })
          : activeVirtualAccount(input),
      getVirtualAccount: async (reference) =>
        remoteStatus === "Pending"
          ? activeVirtualAccount(
              {
                reference,
                accountName: "Ada Lovelace",
                customer: { email: user.email, name: "Ada Lovelace" },
              },
              { status: "Pending", accounts: [], accountName: null },
            )
          : activeVirtualAccount({
              reference,
              accountName: "Ada Lovelace",
              customer: { email: user.email, name: "Ada Lovelace" },
            }),
    });
    setHePaidProvider(stub.provider);

    const first = await provisionSalaryAccount(user);
    expect(first.status).toBe(201);
    const pendingView = (await first.json()).data.salaryAccount;
    expect(pendingView).toMatchObject({
      status: "pending",
      statusLabel: "Setting up",
      accountNumber: null,
      bankName: null,
      provisionedAt: null,
      canRetry: false,
    });

    const again = await provisionSalaryAccount(user);
    expect(again.status).toBe(200);
    expect((await again.json()).data.salaryAccount).toMatchObject({
      id: pendingView.id,
      status: "pending",
    });
    expect(stub.calls.createVirtualAccount).toHaveLength(1);
    expect(stub.calls.getVirtualAccount).toHaveLength(1);

    remoteStatus = "Active";
    const refreshed = await getSalaryAccount(user, "?refresh=1");
    expect(refreshed.status).toBe(200);
    expect((await refreshed.json()).data.salaryAccount).toMatchObject({
      id: pendingView.id,
      status: "active",
      statusLabel: "Ready",
      bankName: "Moniepoint Microfinance Bank",
      accountNumber: "6254727989",
    });
    expect(stub.calls.createVirtualAccount).toHaveLength(1);
    expect(stub.calls.getVirtualAccount).toHaveLength(2);
  });

  it("records a failed provisioning attempt and retries with a fresh reference", async () => {
    const user = await createApprovedUser();
    let attempts = 0;
    const stub = createStubHePaidProvider({
      createVirtualAccount: async (input) => {
        attempts += 1;
        if (attempts === 1) {
          return activeVirtualAccount(input, {
            status: "Failed",
            accounts: [],
            accountName: null,
            failureReason: "gateway refused the account",
          });
        }
        return activeVirtualAccount(input, {
          accounts: [
            {
              bankCode: "50515",
              bankName: "Moniepoint Microfinance Bank",
              accountNumber: "0123456789",
              accountName: input.accountName ?? "PaySplit user",
            },
          ],
        });
      },
    });
    setHePaidProvider(stub.provider);

    const failedRes = await provisionSalaryAccount(user);
    expect(failedRes.status).toBe(201);
    const failed = (await failedRes.json()).data.salaryAccount;
    expect(failed).toMatchObject({
      status: "failed",
      statusLabel: "Setup failed",
      accountNumber: null,
      failureReason: "gateway_refused",
      canRetry: true,
    });
    expect(JSON.stringify(failed)).not.toContain("gateway refused the account");

    const retryRes = await provisionSalaryAccount(user);
    expect(retryRes.status).toBe(200);
    expect((await retryRes.json()).data.salaryAccount).toMatchObject({
      id: failed.id,
      status: "active",
      accountNumber: "0123456789",
      failureReason: null,
      canRetry: false,
    });

    expect(stub.calls.createVirtualAccount).toHaveLength(2);
    expect(
      stub.calls.createVirtualAccount.map((call) => call.input.reference),
    ).toEqual([
      `salary_${user.user.id}`,
      `salary_${user.user.id}:2`,
    ]);
    expect(
      stub.calls.createVirtualAccount.map((call) => call.idempotencyKey),
    ).toEqual([
      `salary-account:salary_${user.user.id}`,
      `salary-account:salary_${user.user.id}:2`,
    ]);
    const row = await loadSalaryAccountRow(user.user.id);
    expect(row).toMatchObject({
      id: failed.id,
      status: "active",
      providerReference: `salary_${user.user.id}:2`,
      accountNumber: "0123456789",
    });
    expect(row.metadata).toMatchObject({ attempt: 2 });
  });

  it("verifies webhook signatures and deduplicates repeated deliveries", async () => {
    const user = await createApprovedUser();
    const stub = createStubHePaidProvider();
    setHePaidProvider(stub.provider);
    const account = await provisionActiveSalaryAccount(user);
    const transaction = makeTransaction(account);
    stub.addTransaction(account.providerReference, transaction);

    const event = creditEvent(account, transaction);

    const invalid = await sendWebhook(event, { secret: "wrong-secret" });
    expect(invalid.status).toBe(401);
    expect(await invalid.json()).toEqual({
      error: {
        code: "INVALID_SIGNATURE",
        message: "Invalid webhook signature.",
      },
    });
    expect(await db.select().from(schema.webhookEvents)).toHaveLength(0);
    expect(await db.select().from(schema.jobs)).toHaveLength(0);

    const valid = await sendWebhook(event);
    expect(valid.status).toBe(200);
    expect(await valid.json()).toEqual({ data: { received: true } });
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
    expect(
      await db
        .select()
        .from(schema.salaryPayments)
        .where(eq(schema.salaryPayments.userId, user.user.id)),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.userId, user.user.id)),
    ).toHaveLength(1);

    const duplicate = await sendWebhook(event);
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({
      data: { received: true, duplicate: true },
    });
    expect(scheduledTasks).toHaveLength(0);
    expect(await db.select().from(schema.webhookEvents)).toHaveLength(1);
    expect(await db.select().from(schema.jobs)).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.salaryPayments)
        .where(eq(schema.salaryPayments.userId, user.user.id)),
    ).toHaveLength(1);
  });

  it("records a salary credit once for repeated events and only for the right account", async () => {
    const userA = await createApprovedUser({ firstName: "Ada" });
    const userB = await createApprovedUser({ firstName: "Grace" });
    const stub = createStubHePaidProvider();
    setHePaidProvider(stub.provider);

    const accountA = await provisionActiveSalaryAccount(userA);
    const accountB = await provisionActiveSalaryAccount(userB);
    expect(accountA.providerAccountId).not.toBe(accountB.providerAccountId);

    const transactionA = makeTransaction(accountA);
    const transactionB = makeTransaction(accountB);
    stub.addTransaction(accountA.providerReference, transactionA);
    stub.addTransaction(accountB.providerReference, transactionB);

    const eventA = creditEvent(accountA, transactionA);
    expect((await sendWebhook(eventA)).status).toBe(200);
    await runScheduledTasks();

    let paymentsA = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, userA.user.id));
    let paymentsB = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, userB.user.id));
    expect(paymentsA).toHaveLength(1);
    expect(paymentsA[0]).toMatchObject({
      providerTransactionId: transactionA.id,
      status: "confirmed",
      amountMinor: 2_300_000,
    });
    expect(paymentsB).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.userId, userA.user.id)),
    ).toHaveLength(1);
    const balanceA = await getAccountBalance(
      (await ensureUserSalaryAccount(userA.user.id)).id,
    );
    expect(balanceA).toMatchObject({
      postedBalanceMinor: 2_300_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 2_300_000,
    });

    // Same event id: duplicate no-op.
    const duplicate = await sendWebhook(eventA);
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({
      data: { received: true, duplicate: true },
    });
    expect(scheduledTasks).toHaveLength(0);

    // New event id carrying the same provider transaction: still one credit.
    const repeated = await sendWebhook(creditEvent(accountA, transactionA));
    expect(repeated.status).toBe(200);
    await runScheduledTasks();
    paymentsA = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, userA.user.id));
    expect(paymentsA).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.ledgerTransactions)
        .where(eq(schema.ledgerTransactions.userId, userA.user.id)),
    ).toHaveLength(1);

    // Credit to account B is recorded only for B.
    const eventB = creditEvent(accountB, transactionB);
    expect((await sendWebhook(eventB)).status).toBe(200);
    await runScheduledTasks();
    paymentsB = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, userB.user.id));
    expect(paymentsB).toHaveLength(1);
    expect(paymentsB[0]).toMatchObject({
      providerTransactionId: transactionB.id,
      status: "confirmed",
    });
    paymentsA = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, userA.user.id));
    expect(paymentsA).toHaveLength(1);
    const balanceB = await getAccountBalance(
      (await ensureUserSalaryAccount(userB.user.id)).id,
    );
    expect(balanceB.postedBalanceMinor).toBe(2_300_000);

    // A transaction whose virtualAccountId belongs to B is ignored when the
    // webhook is presented against A, even if A's provider list returns it.
    const misrouted = makeTransaction(accountA, {
      virtualAccountId: accountB.providerAccountId,
    });
    stub.addTransaction(accountA.providerReference, misrouted);
    const misroutedEvent = creditEvent(accountA, misrouted);
    expect((await sendWebhook(misroutedEvent)).status).toBe(200);
    await runScheduledTasks();

    const [misroutedRow] = await db
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.eventId, String(misroutedEvent.id)));
    expect(misroutedRow.status).toBe("ignored");
    const allPayments = await db
      .select()
      .from(schema.salaryPayments)
      .where(
        inArray(schema.salaryPayments.userId, [userA.user.id, userB.user.id]),
      );
    expect(allPayments).toHaveLength(2);
    expect(allPayments.map((payment) => payment.providerTransactionId)).not.toContain(
      misrouted.id,
    );
  });

  it("completes a beneficiary transfer on a signed success webhook without double-paying duplicates", async () => {
    const fixture = await createTransferFixture();
    const stub = createStubHePaidProvider();
    setHePaidProvider(stub.provider);

    const initiated = await initiateTransferForAllocation(fixture.allocationId);
    expect(initiated.created).toBe(true);
    expect(initiated.transfer).toMatchObject({
      status: "pending",
      providerReference: `trf:${fixture.allocationId}`,
      amountMinor: 200_000,
    });
    expect(stub.calls.createTransfer).toHaveLength(1);
    const [stored] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, initiated.transfer.id));

    const succeededDto = pendingTransferDto(
      stub.calls.createTransfer[0].input,
      {
        id: stored.providerTransferId!,
        status: "Succeeded",
        fee: 5_000,
        completedAt: "2026-11-01T16:02:10+00:00",
      },
    );
    const event = transferEvent("transfer.succeeded", succeededDto);
    expect((await sendWebhook(event)).status).toBe(200);
    await runScheduledTasks();

    const [succeeded] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, initiated.transfer.id));
    expect(succeeded).toMatchObject({
      status: "succeeded",
      failureReason: null,
      feeMinor: 5_000,
    });
    expect(succeeded.completedAt).toBeTruthy();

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

    const [transferLedger] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        eq(
          schema.ledgerTransactions.reference,
          `ltx:trf:${initiated.transfer.id}`,
        ),
      );
    expect(transferLedger.status).toBe("succeeded");
    const balance = await getAccountBalance(fixture.salaryLedgerAccountId);
    expect(balance).toMatchObject({
      postedBalanceMinor: 800_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 800_000,
    });

    const duplicate = await sendWebhook(event);
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({
      data: { received: true, duplicate: true },
    });
    expect(scheduledTasks).toHaveLength(0);

    const repeated = await sendWebhook(
      transferEvent("transfer.succeeded", succeededDto),
    );
    expect(repeated.status).toBe(200);
    await runScheduledTasks();
    expect(
      await db
        .select()
        .from(schema.transfers)
        .where(eq(schema.transfers.userId, fixture.userId)),
    ).toHaveLength(1);
    const afterDuplicate = await getAccountBalance(
      fixture.salaryLedgerAccountId,
    );
    expect(afterDuplicate).toMatchObject({
      postedBalanceMinor: 800_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 800_000,
    });
  });

  it("marks a provider-failed transfer failed and releases the hold", async () => {
    const fixture = await createTransferFixture();
    const stub = createStubHePaidProvider({
      createTransfer: async (input) =>
        pendingTransferDto(input, {
          id: `trf-failed-${randomUUID()}`,
          status: "Failed",
          failureReason: "insufficient_funds",
          completedAt: "2026-11-01T16:02:10+00:00",
        }),
    });
    setHePaidProvider(stub.provider);

    const result = await initiateTransferForAllocation(fixture.allocationId);
    expect(result.transfer).toMatchObject({
      status: "failed",
      failureReason: "insufficient_funds",
    });
    expect(result.transfer.completedAt).toBeTruthy();

    const [allocation] = await db
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.id, fixture.allocationId));
    expect(allocation.status).toBe("failed");
    const [execution] = await db
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.id, fixture.executionId));
    expect(execution.status).toBe("failed");

    const balance = await getAccountBalance(fixture.salaryLedgerAccountId);
    expect(balance).toMatchObject({
      postedBalanceMinor: 1_000_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 1_000_000,
    });
    expect(stub.calls.createTransfer).toHaveLength(1);
  });

  it("marks a timed-out transfer uncertain and reconciles it to success", async () => {
    const fixture = await createTransferFixture();
    let attemptedInput: HePaidCreateTransferInput | null = null;
    const stub = createStubHePaidProvider({
      createTransfer: async (input) => {
        attemptedInput = input;
        throw new HePaidError("timeout", "HePaid request timed out.", {
          retryable: true,
        });
      },
      getTransfer: async (reference) => {
        if (!attemptedInput) {
          throw new HePaidError("not_found", "HePaid resource not found.", {
            status: 404,
          });
        }
        expect(reference).toBe(attemptedInput.reference);
        return pendingTransferDto(attemptedInput, {
          id: "trf-timeout-reconciled",
          status: "Succeeded",
          fee: 0,
          completedAt: "2026-11-01T16:02:10+00:00",
        });
      },
    });
    setHePaidProvider(stub.provider);

    const initiated = await initiateTransferForAllocation(fixture.allocationId);
    expect(initiated.transfer).toMatchObject({
      status: "uncertain",
      failureReason: "timeout",
      attemptCount: 1,
    });
    const held = await getAccountBalance(fixture.salaryLedgerAccountId);
    expect(held).toMatchObject({
      postedBalanceMinor: 1_000_000,
      pendingHoldMinor: 200_000,
      availableBalanceMinor: 800_000,
    });

    const reconciled = await reconcileTransfer(initiated.transfer.id, {
      provider: stub.provider,
    });
    expect(reconciled).toMatchObject({
      reconciled: true,
      retried: false,
      outcome: "updated",
      transfer: {
        id: initiated.transfer.id,
        status: "succeeded",
        attemptCount: 1,
      },
    });
    const [reconciledRow] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, initiated.transfer.id));
    expect(reconciledRow.providerTransferId).toBe("trf-timeout-reconciled");
    expect(stub.calls.createTransfer).toHaveLength(1);
    expect(stub.calls.getTransfer).toEqual([
      `trf:${fixture.allocationId}`,
    ]);

    const [allocation] = await db
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.id, fixture.allocationId));
    expect(allocation.status).toBe("succeeded");
    const [execution] = await db
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.id, fixture.executionId));
    expect(execution.status).toBe("successful");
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
    const settled = await getAccountBalance(fixture.salaryLedgerAccountId);
    expect(settled).toMatchObject({
      postedBalanceMinor: 800_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 800_000,
    });
  });

  it("retries an uncertain transfer with the same key and never creates a second transfer", async () => {
    const fixture = await createTransferFixture();
    let attempts = 0;
    const transfersByKey = new Map<string, HePaidTransfer>();
    const stub = createStubHePaidProvider({
      createTransfer: async (input, idempotencyKey) => {
        attempts += 1;
        if (attempts === 1) {
          throw new HePaidError("timeout", "HePaid request timed out.", {
            retryable: true,
          });
        }
        const existing = transfersByKey.get(idempotencyKey);
        if (existing) return existing;
        const created = pendingTransferDto(input, {
          id: "trf-retry-single",
          status: "Pending",
          fee: 0,
        });
        transfersByKey.set(idempotencyKey, created);
        return created;
      },
    });
    setHePaidProvider(stub.provider);

    const initiated = await initiateTransferForAllocation(fixture.allocationId);
    expect(initiated.transfer.status).toBe("uncertain");

    const reconciled = await reconcileTransfer(initiated.transfer.id, {
      provider: stub.provider,
    });
    expect(reconciled).toMatchObject({
      retried: true,
      outcome: "retried",
      transfer: {
        id: initiated.transfer.id,
        status: "pending",
        attemptCount: 2,
      },
    });
    const [reconciledRow] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, initiated.transfer.id));
    expect(reconciledRow.providerTransferId).toBe("trf-retry-single");
    expect(stub.calls.createTransfer).toHaveLength(2);
    expect(stub.calls.createTransfer[0].idempotencyKey).toBe(
      stub.calls.createTransfer[1].idempotencyKey,
    );
    expect(stub.calls.createTransfer[0].input.reference).toBe(
      stub.calls.createTransfer[1].input.reference,
    );
    expect(stub.calls.createTransfer[0].idempotencyKey).toBe(
      `trf:${fixture.allocationId}`,
    );

    const transfers = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.userId, fixture.userId));
    expect(transfers).toHaveLength(1);
    expect(transfers[0]).toMatchObject({
      id: initiated.transfer.id,
      attemptCount: 2,
      providerTransferId: "trf-retry-single",
    });

    const retryAudits = await db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.entityType, "transfer"),
          eq(schema.auditLogs.entityId, initiated.transfer.id),
          eq(schema.auditLogs.action, "transfer.retry_attempt"),
        ),
      );
    expect(retryAudits).toHaveLength(1);
    expect(retryAudits[0].metadata).toMatchObject({
      attemptCount: 2,
      previousStatus: "uncertain",
      idempotencyKey: `trf:${fixture.allocationId}`,
    });

    const replay = await initiateTransferForAllocation(fixture.allocationId);
    expect(replay).toMatchObject({
      created: false,
      transfer: { id: initiated.transfer.id, status: "pending" },
    });
    expect(stub.calls.createTransfer).toHaveLength(2);
    expect(
      await db
        .select()
        .from(schema.transfers)
        .where(eq(schema.transfers.userId, fixture.userId)),
    ).toHaveLength(1);
  });

  it("rejects a duplicate wallet-to-salary request with a changed payload and never moves funds twice", async () => {
    const user = await createApprovedUser();
    const userId = user.user.id;
    const platform = await ensurePlatformAccounts();
    const salary = await ensureUserSalaryAccount(userId);
    await postLedgerTransaction({
      reference: `sal:w2s-phase3:${randomUUID()}`,
      idempotencyKey: `sal:w2s-phase3:${randomUUID()}`,
      type: "salary_received",
      status: "succeeded",
      userId,
      amountMinor: 100_000,
      entries: [
        {
          accountId: platform.platform_cash.id,
          direction: "debit",
          amountMinor: 100_000,
        },
        {
          accountId: salary.id,
          direction: "credit",
          amountMinor: 100_000,
        },
      ],
    });
    const [wallet] = await db
      .insert(schema.wallets)
      .values({ userId, name: "Rent", category: "rent" })
      .returning();
    const walletAccount = await ensureWalletAccount(wallet.id);
    await postLedgerTransaction({
      reference: `alloc:w2s-phase3:${randomUUID()}`,
      idempotencyKey: `alloc:w2s-phase3:${randomUUID()}`,
      type: "wallet_allocation",
      status: "succeeded",
      userId,
      amountMinor: 40_000,
      entries: [
        {
          accountId: salary.id,
          direction: "debit",
          amountMinor: 40_000,
        },
        {
          accountId: walletAccount.id,
          direction: "credit",
          amountMinor: 40_000,
        },
      ],
    });

    const created = await moveRequest(wallet.id, {
      cookie: user.cookie,
      key: "phase3-duplicate-key",
      body: { amountMinor: 15_000 },
    });
    expect(created.status).toBe(201);
    const createdBody = await created.json();
    expect(createdBody.data).toMatchObject({
      movement: {
        type: "wallet_to_salary",
        status: "succeeded",
        amountMinor: 15_000,
        reference: `w2s:${userId}:phase3-duplicate-key`,
      },
      walletBalance: {
        postedBalanceMinor: 25_000,
        availableBalanceMinor: 25_000,
      },
      salaryBalance: {
        postedBalanceMinor: 75_000,
        availableBalanceMinor: 75_000,
      },
    });
    const movementId = createdBody.data.movement.id;

    const replay = await moveRequest(wallet.id, {
      cookie: user.cookie,
      key: "phase3-duplicate-key",
      body: { amountMinor: 15_000 },
    });
    expect(replay.status).toBe(200);
    const replayBody = await replay.json();
    expect(replayBody.data.movement.id).toBe(movementId);
    expect(replayBody.data.walletBalance.postedBalanceMinor).toBe(25_000);
    expect(replayBody.data.salaryBalance.postedBalanceMinor).toBe(75_000);

    const conflict = await moveRequest(wallet.id, {
      cookie: user.cookie,
      key: "phase3-duplicate-key",
      body: { amountMinor: 16_000 },
    });
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error).toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });

    const movements = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        and(
          eq(schema.ledgerTransactions.userId, userId),
          eq(schema.ledgerTransactions.type, "wallet_to_salary"),
        ),
      );
    expect(movements).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.transfers)
        .where(eq(schema.transfers.userId, userId)),
    ).toHaveLength(0);
  });

  it("reconcile job finalizes stuck transfer, pending salary credit and split execution", async () => {
    const transferFixture = await createTransferFixture();
    const salaryUser = await createApprovedUser({
      firstName: "Salary",
      lastName: "Pending",
    });
    const now = new Date();

    const stub = createStubHePaidProvider();
    setHePaidProvider(stub.provider);

    const [account] = await db
      .insert(schema.salaryAccounts)
      .values({
        userId: salaryUser.user.id,
        provider: "hepaid",
        providerAccountId: `va-${randomUUID()}`,
        providerReference: `salary_${salaryUser.user.id}`,
        currency: "NGN",
        bankCode: "035",
        bankName: "Wema Bank",
        accountNumber: "0012345678",
        accountName: "Salary Pending",
        status: "active",
        provisionedAt: now,
      })
      .returning();
    const pendingTransaction = makeTransaction(account, {
      status: "Pending",
      amount: 1_500_000,
      fee: 30_000,
      amountPaid: 0,
      amountDue: 1_500_000,
      paidAt: null,
    });
    stub.addTransaction(account.providerReference, pendingTransaction);
    const recorded = await recordSalaryCredit({
      transaction: pendingTransaction,
      salaryAccount: account,
    });
    expect(recorded).toMatchObject({
      outcome: "processed",
      status: "pending",
      created: true,
    });
    const salaryPaymentId = recorded.salaryPaymentId!;

    const initiated = await initiateTransferForAllocation(
      transferFixture.allocationId,
    );
    expect(initiated.transfer.status).toBe("pending");
    expect(stub.calls.createTransfer).toHaveLength(1);
    stub.updateTransfer(initiated.transfer.providerReference, {
      status: "Succeeded",
      fee: 0,
      completedAt: "2026-11-01T16:02:10+00:00",
    });
    stub.updateTransaction(pendingTransaction.reference, {
      status: "Succeeded",
      amountPaid: pendingTransaction.amount,
      paidAt: "2026-11-01T15:31:35+00:00",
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
      updated: 1,
      errors: 0,
    });
    expect(body.data.salaryPayments).toMatchObject({
      scanned: 1,
      confirmed: 1,
      stillPending: 0,
      failed: 0,
      ignored: 0,
    });

    const [transfer] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, initiated.transfer.id));
    expect(transfer.status).toBe("succeeded");
    const [allocation] = await db
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.id, transferFixture.allocationId));
    expect(allocation.status).toBe("succeeded");
    const [execution] = await db
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.id, transferFixture.executionId));
    expect(execution).toMatchObject({
      status: "successful",
      failureReason: null,
    });
    expect(execution.completedAt).toBeTruthy();

    const [transferLedger] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        eq(
          schema.ledgerTransactions.reference,
          `ltx:trf:${initiated.transfer.id}`,
        ),
      );
    expect(transferLedger.status).toBe("succeeded");
    const transferBalance = await getAccountBalance(
      transferFixture.salaryLedgerAccountId,
    );
    expect(transferBalance).toMatchObject({
      postedBalanceMinor: 800_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 800_000,
    });

    const [payment] = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.id, salaryPaymentId));
    expect(payment).toMatchObject({
      status: "confirmed",
      providerTransactionId: pendingTransaction.id,
    });
    expect(payment.confirmedAt).toBeTruthy();
    const [salaryLedger] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.reference, `sal:${salaryPaymentId}`));
    expect(salaryLedger.status).toBe("succeeded");
    const salaryBalance = await getAccountBalance(
      (await ensureUserSalaryAccount(salaryUser.user.id)).id,
    );
    expect(salaryBalance).toMatchObject({
      postedBalanceMinor: 1_500_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 1_500_000,
    });

    expect(stub.calls.getTransfer).toEqual([
      initiated.transfer.providerReference,
    ]);
    expect(stub.calls.verifyTransaction.map((call) => call.reference)).toEqual([
      pendingTransaction.reference,
    ]);
  });
});
