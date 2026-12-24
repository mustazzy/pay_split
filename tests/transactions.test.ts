import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { GET as transactionsGET } from "@/app/api/v1/transactions/route";
import { GET as transactionDetailGET } from "@/app/api/v1/transactions/[id]/route";
import { GET as receiptGET } from "@/app/api/v1/transactions/[id]/receipt/route";
import { GET as statementsGET } from "@/app/api/v1/statements/route";
import * as schema from "@/lib/db/schema";
import { protectBeneficiaryAccountNumber } from "@/lib/beneficiaries/protection";
import { setHePaidProvider } from "@/lib/hepaid/provider";
import type { HePaidTransaction } from "@/lib/hepaid/transactions";
import { reverseLedgerTransaction } from "@/lib/ledger/posting";
import { transitionLedgerTransaction } from "@/lib/ledger/transitions";
import { recordSalaryCredit } from "@/lib/salary-payments/service";
import { reconcileTransfer } from "@/lib/transfers/service";
import { moveWalletToSalary } from "@/lib/wallets/move-to-salary";
import { getTransactionReceipt } from "@/lib/transactions/receipts";
import { createStubHePaidProvider, pendingTransferDto } from "./stubs/hepaid-provider";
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
    firstName: "Ledger",
    lastName: "Reader",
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
      accountName: "Ledger Reader",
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

async function seedFullHistory() {
  const { user, cookie } = await registerApiUser();
  const salaryAccount = await createSalaryAccount(user.id);
  const wallet = await createWallet(user.id, "Savings");
  const beneficiary = await createBeneficiary(user.id, "Landlord");
  const walletRule = await createRule({
    userId: user.id,
    name: "Savings rule",
    destinationType: "wallet",
    walletId: wallet.id,
    value: 300_000,
    priority: 1,
  });
  const beneficiaryRule = await createRule({
    userId: user.id,
    name: "Rent rule",
    destinationType: "beneficiary",
    beneficiaryId: beneficiary.id,
    value: 200_000,
    priority: 2,
  });

  const stub = createStubHePaidProvider();
  setHePaidProvider(stub.provider);

  const salaryTransaction = makeSalaryTransaction(salaryAccount, 1_000_000);
  await recordSalaryCredit({
    transaction: salaryTransaction,
    salaryAccount,
    provider: stub.provider,
  });

  const [transfer] = await db
    .select()
    .from(schema.transfers)
    .where(eq(schema.transfers.userId, user.id));
  stub.updateTransfer(transfer.providerReference, {
    status: "Succeeded",
    fee: 500,
    completedAt: "2026-12-03T10:00:00.000Z",
  });
  await reconcileTransfer(transfer.id, { provider: stub.provider });

  const movement = await moveWalletToSalary(
    {
      userId: user.id,
      walletId: wallet.id,
      amountMinor: 100_000,
      idempotencyKey: "w2s-history-1",
    },
    { enabled: true },
  );

  await recordSalaryCredit({
    transaction: makeSalaryTransaction(salaryAccount, 50_000, {
      status: "Pending",
    }),
    salaryAccount,
    provider: stub.provider,
  });

  const rows = await db
    .select()
    .from(schema.ledgerTransactions)
    .where(eq(schema.ledgerTransactions.userId, user.id));
  for (const row of rows) {
    let createdAt: Date | null = null;
    if (row.type === "salary_received" && row.status === "succeeded") {
      createdAt = new Date("2026-12-01T10:00:00.000Z");
    } else if (row.type === "wallet_allocation") {
      createdAt = new Date("2026-12-02T10:00:00.000Z");
    } else if (row.type === "beneficiary_transfer") {
      createdAt = new Date("2026-12-03T10:00:00.000Z");
    } else if (row.type === "fee") {
      createdAt = new Date("2026-12-03T11:00:00.000Z");
    } else if (row.type === "wallet_to_salary") {
      createdAt = new Date("2026-12-04T10:00:00.000Z");
    } else if (row.type === "salary_received" && row.status === "pending") {
      createdAt = new Date("2026-12-05T10:00:00.000Z");
    }
    if (createdAt) {
      await db
        .update(schema.ledgerTransactions)
        .set({ createdAt })
        .where(eq(schema.ledgerTransactions.id, row.id));
    }
  }

  return {
    user,
    cookie,
    salaryAccount,
    wallet,
    beneficiary,
    walletRule,
    beneficiaryRule,
    stub,
    salaryTransaction,
    movement,
    transfer,
  };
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
        "ledger_transaction",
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

function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index]!;
    if (inQuotes) {
      if (character === '"') {
        if (csv[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += character;
      }
      continue;
    }
    if (character === '"') {
      inQuotes = true;
    } else if (character === ",") {
      row.push(cell);
      cell = "";
    } else if (character === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (character !== "\r") {
      cell += character;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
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

describe("transaction history API", () => {
  it("lists transactions with filters, search, pagination, duplicate event protection, auth and validation", async () => {
    const fixture = await seedFullHistory();
    const {
      cookie,
      wallet,
      beneficiary,
      salaryAccount,
      salaryTransaction,
    } = fixture;
    const other = await registerApiUser();

    const anonymous = await transactionsGET(
      apiRequest("/api/v1/transactions"),
    );
    expect(anonymous.status).toBe(401);

    // Replaying the provider salary event must not create a duplicate.
    const replay = await recordSalaryCredit({
      transaction: salaryTransaction,
      salaryAccount,
      provider: fixture.stub.provider,
    });
    expect(replay.created).toBe(false);

    const listRes = await transactionsGET(
      apiRequest("/api/v1/transactions", { cookies: cookie }),
    );
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.data.pagination).toEqual({
      limit: 20,
      offset: 0,
      total: 6,
      hasMore: false,
    });
    const transactions = listBody.data.transactions as Array<
      Record<string, unknown>
    >;
    expect(transactions).toHaveLength(6);
    expect(
      transactions.map((transaction) => transaction.type),
    ).toEqual([
      "salary_received",
      "wallet_to_salary",
      "fee",
      "beneficiary_transfer",
      "wallet_allocation",
      "salary_received",
    ]);

    const walletAllocation = transactions.find(
      (transaction) => transaction.type === "wallet_allocation",
    )!;
    expect(walletAllocation).toMatchObject({
      status: "succeeded",
      amountMinor: 300_000,
      currency: "NGN",
      description: "Split allocation to Savings",
      walletId: wallet.id,
      beneficiaryId: null,
      category: "savings",
      receiptAvailable: true,
      statusReason: null,
      statusMessage: null,
      source: {
        kind: "salary_account",
        name: "Salary account",
        bankName: "Wema Bank",
        accountNumberMasked: "••••••5678",
      },
      destination: {
        kind: "wallet",
        id: wallet.id,
        name: "Savings",
      },
      relatedSplitRule: {
        name: "Savings rule",
        destinationType: "wallet",
      },
      relatedSplitExecution: {
        reference: expect.stringMatching(/^split:auto:/),
        status: "successful",
      },
    });

    const beneficiaryTransfer = transactions.find(
      (transaction) => transaction.type === "beneficiary_transfer",
    )!;
    expect(beneficiaryTransfer).toMatchObject({
      status: "succeeded",
      amountMinor: 200_000,
      beneficiaryId: beneficiary.id,
      category: "rent",
      provider: "hepaid",
      providerReference: expect.any(String),
      feeMinor: 500,
      receiptAvailable: true,
      destination: {
        kind: "beneficiary",
        id: beneficiary.id,
        name: "Landlord",
        accountName: "ADA OBI",
        bankCode: "058",
        bankName: "Guaranty Trust Bank",
      },
      source: { kind: "salary_account" },
      relatedSplitRule: {
        name: "Rent rule",
        destinationType: "beneficiary",
      },
    });

    const pendingSalary = transactions.find(
      (transaction) =>
        transaction.type === "salary_received" && transaction.status === "pending",
    )!;
    expect(pendingSalary).toMatchObject({
      status: "pending",
      amountMinor: 50_000,
      receiptAvailable: false,
      statusMessage: expect.stringContaining("waiting"),
      source: {
        kind: "bank_account",
        name: "BOLA ADE",
        bankCode: "057",
        accountNumberMasked: expect.stringContaining("••"),
      },
      destination: { kind: "salary_account", name: "Salary account" },
    });

    const feeTransaction = transactions.find(
      (transaction) => transaction.type === "fee",
    )!;
    expect(feeTransaction).toMatchObject({
      status: "succeeded",
      amountMinor: 500,
      feeMinor: 500,
      receiptAvailable: false,
      source: { kind: "platform" },
      destination: { kind: "external" },
    });

    expect(JSON.stringify(listBody)).not.toContain("0123456789");
    expect(JSON.stringify(listBody)).not.toContain("0012345678");

    const typeRes = await transactionsGET(
      apiRequest("/api/v1/transactions?type=beneficiary_transfer", {
        cookies: cookie,
      }),
    );
    const typeBody = await typeRes.json();
    expect(typeBody.data.pagination.total).toBe(1);
    expect(typeBody.data.transactions[0].type).toBe("beneficiary_transfer");

    const feeRes = await transactionsGET(
      apiRequest("/api/v1/transactions?type=fee", { cookies: cookie }),
    );
    expect((await feeRes.json()).data.pagination.total).toBe(1);

    const statusRes = await transactionsGET(
      apiRequest("/api/v1/transactions?status=pending", { cookies: cookie }),
    );
    const statusBody = await statusRes.json();
    expect(statusBody.data.pagination.total).toBe(1);
    expect(statusBody.data.transactions[0].status).toBe("pending");

    const succeededRes = await transactionsGET(
      apiRequest("/api/v1/transactions?status=succeeded", { cookies: cookie }),
    );
    expect((await succeededRes.json()).data.pagination.total).toBe(5);

    const walletRes = await transactionsGET(
      apiRequest(`/api/v1/transactions?walletId=${wallet.id}`, {
        cookies: cookie,
      }),
    );
    const walletBody = await walletRes.json();
    expect(
      walletBody.data.transactions.map((transaction: { type: string }) => transaction.type).sort(),
    ).toEqual(["wallet_allocation", "wallet_to_salary"]);

    const beneficiaryRes = await transactionsGET(
      apiRequest(`/api/v1/transactions?beneficiaryId=${beneficiary.id}`, {
        cookies: cookie,
      }),
    );
    const beneficiaryBody = await beneficiaryRes.json();
    expect(
      beneficiaryBody.data.transactions
        .map((transaction: { type: string }) => transaction.type)
        .sort(),
    ).toEqual(["beneficiary_transfer", "fee"]);

    const dateRes = await transactionsGET(
      apiRequest("/api/v1/transactions?from=2026-12-02&to=2026-12-03", {
        cookies: cookie,
      }),
    );
    const dateBody = await dateRes.json();
    expect(dateBody.data.pagination.total).toBe(3);
    expect(
      dateBody.data.transactions.map((transaction: { type: string }) => transaction.type),
    ).toEqual(["fee", "beneficiary_transfer", "wallet_allocation"]);

    const searchDescriptionRes = await transactionsGET(
      apiRequest("/api/v1/transactions?search=savings", { cookies: cookie }),
    );
    const searchDescriptionBody = await searchDescriptionRes.json();
    expect(searchDescriptionBody.data.transactions).toHaveLength(1);
    expect(searchDescriptionBody.data.transactions[0].type).toBe(
      "wallet_allocation",
    );

    const searchReferenceRes = await transactionsGET(
      apiRequest(
        `/api/v1/transactions?search=${encodeURIComponent(
          String(beneficiaryTransfer.reference),
        )}`,
        { cookies: cookie },
      ),
    );
    const searchReferenceBody = await searchReferenceRes.json();
    expect(searchReferenceBody.data.transactions).toHaveLength(1);
    expect(searchReferenceBody.data.transactions[0].type).toBe(
      "beneficiary_transfer",
    );

    const searchFeeReferenceRes = await transactionsGET(
      apiRequest("/api/v1/transactions?search=ltx%3Atrf-fee", {
        cookies: cookie,
      }),
    );
    const searchFeeReferenceBody = await searchFeeReferenceRes.json();
    expect(searchFeeReferenceBody.data.transactions).toHaveLength(1);
    expect(searchFeeReferenceBody.data.transactions[0].type).toBe("fee");

    const noMatchRes = await transactionsGET(
      apiRequest("/api/v1/transactions?search=no-such-description", {
        cookies: cookie,
      }),
    );
    expect((await noMatchRes.json()).data.transactions).toEqual([]);

    const pageRes = await transactionsGET(
      apiRequest("/api/v1/transactions?limit=2&offset=1", { cookies: cookie }),
    );
    const pageBody = await pageRes.json();
    expect(pageBody.data.pagination).toEqual({
      limit: 2,
      offset: 1,
      total: 6,
      hasMore: true,
    });
    expect(
      pageBody.data.transactions.map((transaction: { type: string }) => transaction.type),
    ).toEqual(["wallet_to_salary", "fee"]);

    const otherListRes = await transactionsGET(
      apiRequest("/api/v1/transactions", { cookies: other.cookie }),
    );
    expect((await otherListRes.json()).data.transactions).toEqual([]);

    const combinedRes = await transactionsGET(
      apiRequest(
        `/api/v1/transactions?type=beneficiary_transfer&status=succeeded&beneficiaryId=${beneficiary.id}&search=Beneficiary`,
        { cookies: cookie },
      ),
    );
    expect(combinedRes.status).toBe(200);
    const combinedBody = await combinedRes.json();
    expect(combinedBody.data.transactions).toHaveLength(1);
    expect(combinedBody.data.transactions[0].type).toBe(
      "beneficiary_transfer",
    );

    for (const query of [
      "type=bogus",
      "status=bogus",
      "walletId=not-a-uuid",
      "beneficiaryId=not-a-uuid",
      "from=2026-12-05&to=2026-12-01",
      "from=2026-02-30",
      "to=bad-date",
      "limit=0",
      "limit=101",
      "limit=abc",
      "offset=-1",
      `search=${"a".repeat(101)}`,
    ]) {
      const invalidRes = await transactionsGET(
        apiRequest(`/api/v1/transactions?${query}`, { cookies: cookie }),
      );
      expect(invalidRes.status).toBe(400);
      expect(await invalidRes.json()).toMatchObject({
        error: { code: "VALIDATION_ERROR" },
      });
    }
  });

  it("returns full FR-23 detail with reasons, uncertain handling, reversal links and isolation", async () => {
    const { user, cookie, salaryAccount, walletRule, beneficiaryRule } =
      await seedFullHistory();
    const other = await registerApiUser();

    const listRes = await transactionsGET(
      apiRequest("/api/v1/transactions", { cookies: cookie }),
    );
    const listBody = await listRes.json();
    const transactions = listBody.data.transactions as Array<{
      id: string;
      type: string;
      status: string;
    }>;
    const walletAllocationId = transactions.find(
      (transaction) => transaction.type === "wallet_allocation",
    )!.id;
    const beneficiaryTransferId = transactions.find(
      (transaction) => transaction.type === "beneficiary_transfer",
    )!.id;
    const salaryReceivedId = transactions.find(
      (transaction) =>
        transaction.type === "salary_received" && transaction.status === "succeeded",
    )!.id;

    const anonymous = await transactionDetailGET(
      apiRequest(`/api/v1/transactions/${salaryReceivedId}`),
      { params: Promise.resolve({ id: salaryReceivedId }) },
    );
    expect(anonymous.status).toBe(401);

    const invalidId = await transactionDetailGET(
      apiRequest("/api/v1/transactions/not-a-uuid", { cookies: cookie }),
      { params: Promise.resolve({ id: "not-a-uuid" }) },
    );
    expect(invalidId.status).toBe(400);
    expect(await invalidId.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fields: { transactionId: expect.any(String) },
      },
    });

    const salaryDetailRes = await transactionDetailGET(
      apiRequest(`/api/v1/transactions/${salaryReceivedId}`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: salaryReceivedId }) },
    );
    expect(salaryDetailRes.status).toBe(200);
    const salaryDetail = (await salaryDetailRes.json()).data.transaction;
    expect(salaryDetail).toMatchObject({
      id: salaryReceivedId,
      reference: expect.stringMatching(/^sal:/),
      type: "salary_received",
      status: "succeeded",
      statusReason: null,
      statusMessage: null,
      amountMinor: 1_000_000,
      currency: "NGN",
      description: "Salary received",
      createdAt: "2026-12-01T10:00:00.000Z",
      source: {
        kind: "bank_account",
        name: "BOLA ADE",
        accountName: "BOLA ADE",
        bankCode: "057",
        accountNumberMasked: expect.stringContaining("••"),
      },
      destination: {
        kind: "salary_account",
        name: "Salary account",
        accountName: "Ledger Reader",
        bankCode: "035",
        bankName: "Wema Bank",
        accountNumberMasked: "••••••5678",
      },
      provider: "hepaid",
      providerReference: expect.any(String),
      feeMinor: 0,
      feeBearer: "Organization",
      receiptAvailable: true,
      relatedSplitRule: null,
      relatedSplitExecution: null,
      reversesTransaction: null,
      reversedByTransaction: null,
    });

    const allocationDetailRes = await transactionDetailGET(
      apiRequest(`/api/v1/transactions/${walletAllocationId}`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: walletAllocationId }) },
    );
    const allocationDetail = (await allocationDetailRes.json()).data.transaction;
    expect(allocationDetail).toMatchObject({
      type: "wallet_allocation",
      status: "succeeded",
      relatedSplitRule: {
        id: walletRule.id,
        name: "Savings rule",
        destinationType: "wallet",
      },
      relatedSplitExecution: {
        reference: expect.stringMatching(/^split:auto:/),
        trigger: "automatic",
        status: "successful",
      },
    });

    const transferDetailRes = await transactionDetailGET(
      apiRequest(`/api/v1/transactions/${beneficiaryTransferId}`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: beneficiaryTransferId }) },
    );
    const transferDetail = (await transferDetailRes.json()).data.transaction;
    expect(transferDetail).toMatchObject({
      type: "beneficiary_transfer",
      status: "succeeded",
      provider: "hepaid",
      providerReference: expect.any(String),
      feeMinor: 500,
      destination: {
        kind: "beneficiary",
        name: "Landlord",
        accountName: "ADA OBI",
        bankCode: "058",
        bankName: "Guaranty Trust Bank",
      },
      relatedSplitRule: {
        id: beneficiaryRule.id,
        name: "Rent rule",
        destinationType: "beneficiary",
      },
      relatedSplitExecution: {
        reference: expect.stringMatching(/^split:auto:/),
      },
    });
    expect(JSON.stringify(transferDetail)).not.toContain("0123456789");

    const otherDetail = await transactionDetailGET(
      apiRequest(`/api/v1/transactions/${salaryReceivedId}`, {
        cookies: other.cookie,
      }),
      { params: Promise.resolve({ id: salaryReceivedId }) },
    );
    expect(otherDetail.status).toBe(404);
    expect(await otherDetail.json()).toMatchObject({
      error: { code: "TRANSACTION_NOT_FOUND" },
    });

    const missingId = randomUUID();
    const missingDetail = await transactionDetailGET(
      apiRequest(`/api/v1/transactions/${missingId}`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: missingId }) },
    );
    expect(missingDetail.status).toBe(404);

    // Failed beneficiary transfer with reason and next step.
    const failingStub = createStubHePaidProvider({
      createTransfer: async (input) =>
        pendingTransferDto(input, {
          status: "Failed",
          failureReason: "rejected",
          completedAt: "2026-12-06T10:00:00.000Z",
        }),
    });
    setHePaidProvider(failingStub.provider);
    await recordSalaryCredit({
      transaction: makeSalaryTransaction(salaryAccount, 600_000),
      salaryAccount,
      provider: failingStub.provider,
    });

    const failedListRes = await transactionsGET(
      apiRequest("/api/v1/transactions?type=beneficiary_transfer&status=failed", {
        cookies: cookie,
      }),
    );
    const failedList = (await failedListRes.json()).data.transactions;
    expect(failedList).toHaveLength(1);
    const failedDetailRes = await transactionDetailGET(
      apiRequest(`/api/v1/transactions/${failedList[0].id}`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: failedList[0].id }) },
    );
    const failedDetail = (await failedDetailRes.json()).data.transaction;
    expect(failedDetail).toMatchObject({
      type: "beneficiary_transfer",
      status: "failed",
      statusReason: "rejected",
      receiptAvailable: false,
    });
    expect(failedDetail.statusMessage).toContain("rejected by the provider");

    const failedReceipt = await receiptGET(
      apiRequest(`/api/v1/transactions/${failedList[0].id}/receipt`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: failedList[0].id }) },
    );
    expect(failedReceipt.status).toBe(409);
    expect(await failedReceipt.json()).toMatchObject({
      error: { code: "RECEIPT_UNAVAILABLE" },
    });

    // Uncertain provider response stays processing, never presented as failed.
    const pendingStub = createStubHePaidProvider();
    setHePaidProvider(pendingStub.provider);
    await recordSalaryCredit({
      transaction: makeSalaryTransaction(salaryAccount, 700_000),
      salaryAccount,
      provider: pendingStub.provider,
    });
    const pendingListRes = await transactionsGET(
      apiRequest("/api/v1/transactions?type=beneficiary_transfer&status=pending", {
        cookies: cookie,
      }),
      );
    const pendingList = (await pendingListRes.json()).data.transactions;
    expect(pendingList).toHaveLength(1);
    const uncertainLedgerId = pendingList[0].id as string;
    const [uncertainRow] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.id, uncertainLedgerId));
    expect(uncertainRow?.transferId).toBeTruthy();
    await db
      .update(schema.transfers)
      .set({ status: "uncertain" })
      .where(eq(schema.transfers.id, uncertainRow!.transferId!));
    await transitionLedgerTransaction({
      transactionId: uncertainLedgerId,
      to: "processing",
    });

    const uncertainDetailRes = await transactionDetailGET(
      apiRequest(`/api/v1/transactions/${uncertainLedgerId}`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: uncertainLedgerId }) },
    );
    const uncertainDetail = (await uncertainDetailRes.json()).data.transaction;
    expect(uncertainDetail).toMatchObject({
      status: "processing",
      receiptAvailable: false,
      statusMessage: expect.stringContaining("uncertain"),
    });
    expect(uncertainDetail.statusMessage).toContain("not marked as failed");
    expect(uncertainDetail.status).not.toBe("failed");

    // Reversal remains visible and links to the original transaction.
    const movement = await moveWalletToSalary(
      {
        userId: user.id,
        walletId: (await db
          .select({ id: schema.wallets.id })
          .from(schema.wallets)
          .where(eq(schema.wallets.userId, user.id))
          .limit(1))[0]!.id,
        amountMinor: 25_000,
        idempotencyKey: "w2s-reversal-1",
      },
      { enabled: true },
    );
    const reversed = await reverseLedgerTransaction({
      transactionId: movement.movement.id,
      idempotencyKey: "rev-w2s-1",
    });

    const originalDetailRes = await transactionDetailGET(
      apiRequest(`/api/v1/transactions/${movement.movement.id}`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: movement.movement.id }) },
    );
    const originalDetail = (await originalDetailRes.json()).data.transaction;
    expect(originalDetail).toMatchObject({
      status: "reversed",
      receiptAvailable: false,
      reversesTransaction: null,
      reversedByTransaction: {
        id: reversed.reversal.id,
        reference: reversed.reversal.reference,
      },
    });

    const reversalDetailRes = await transactionDetailGET(
      apiRequest(`/api/v1/transactions/${reversed.reversal.id}`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: reversed.reversal.id }) },
    );
    const reversalDetail = (await reversalDetailRes.json()).data.transaction;
    expect(reversalDetail).toMatchObject({
      type: "reversal",
      status: "succeeded",
      amountMinor: 25_000,
      receiptAvailable: false,
      reversesTransaction: {
        id: movement.movement.id,
        reference: movement.movement.reference,
        type: "wallet_to_salary",
        status: "reversed",
      },
      source: { kind: "salary_account" },
      destination: { kind: "wallet" },
    });

    const reversedListRes = await transactionsGET(
      apiRequest("/api/v1/transactions?status=reversed", { cookies: cookie }),
    );
    const reversedList = (await reversedListRes.json()).data.transactions;
    expect(reversedList.map((transaction: { id: string }) => transaction.id)).toContain(
      movement.movement.id,
    );
  });
});

describe("transaction receipts", () => {
  it("downloads receipts whose content matches the authoritative transaction and rejects unsupported ones", async () => {
    const { user, cookie } = await seedFullHistory();
    const other = await registerApiUser();

    const listRes = await transactionsGET(
      apiRequest("/api/v1/transactions", { cookies: cookie }),
    );
    const transactions = (await listRes.json()).data.transactions as Array<{
      id: string;
      reference: string;
      type: string;
      status: string;
    }>;
    const receiptTransactionIds = transactions
      .filter(
        (transaction) =>
          transaction.status === "succeeded" &&
          ["salary_received", "wallet_allocation", "beneficiary_transfer"].includes(
            transaction.type,
          ),
      )
      .map((transaction) => transaction.id);
    expect(receiptTransactionIds).toHaveLength(3);

    for (const transactionId of receiptTransactionIds) {
      const detailRes = await transactionDetailGET(
        apiRequest(`/api/v1/transactions/${transactionId}`, {
          cookies: cookie,
        }),
        { params: Promise.resolve({ id: transactionId }) },
      );
      expect(detailRes.status).toBe(200);
      const detail = (await detailRes.json()).data.transaction;

      const receiptRes = await receiptGET(
        apiRequest(`/api/v1/transactions/${transactionId}/receipt`, {
          cookies: cookie,
        }),
        { params: Promise.resolve({ id: transactionId }) },
      );
      expect(receiptRes.status).toBe(200);
      expect(receiptRes.headers.get("content-type")).toBe("application/pdf");
      expect(receiptRes.headers.get("content-disposition")).toMatch(
        /^attachment; filename="paysplit-receipt-.+\.pdf"$/,
      );
      const bytes = new Uint8Array(await receiptRes.arrayBuffer());
      expect(Buffer.from(bytes.slice(0, 5)).toString("utf8")).toBe("%PDF-");
      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
      expect(pdf.getTitle()).toBe(`PaySplit receipt ${detail.reference}`);

      const receipt = await getTransactionReceipt(user.id, transactionId);
      expect(receipt.receiptNumber).toBe(detail.reference);
      expect(Number.isNaN(new Date(receipt.generatedAt).getTime())).toBe(false);
      expect(receipt.transaction).toEqual(detail);
      expect(receipt.transaction).toMatchObject({
        reference: detail.reference,
        amountMinor: detail.amountMinor,
        status: "succeeded",
        source: detail.source,
        destination: detail.destination,
      });
    }

    const anonymous = await receiptGET(
      apiRequest(
        `/api/v1/transactions/${receiptTransactionIds[0]}/receipt`,
      ),
      { params: Promise.resolve({ id: receiptTransactionIds[0]! }) },
    );
    expect(anonymous.status).toBe(401);

    const invalidId = await receiptGET(
      apiRequest("/api/v1/transactions/not-a-uuid/receipt", {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: "not-a-uuid" }) },
    );
    expect(invalidId.status).toBe(400);

    const otherReceipt = await receiptGET(
      apiRequest(
        `/api/v1/transactions/${receiptTransactionIds[0]}/receipt`,
        { cookies: other.cookie },
      ),
      { params: Promise.resolve({ id: receiptTransactionIds[0]! }) },
    );
    expect(otherReceipt.status).toBe(404);

    const missingId = randomUUID();
    const missingReceipt = await receiptGET(
      apiRequest(`/api/v1/transactions/${missingId}/receipt`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: missingId }) },
    );
    expect(missingReceipt.status).toBe(404);

    const pendingTransaction = transactions.find(
      (transaction) =>
        transaction.type === "salary_received" && transaction.status === "pending",
    )!;
    const pendingReceipt = await receiptGET(
      apiRequest(`/api/v1/transactions/${pendingTransaction.id}/receipt`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: pendingTransaction.id }) },
    );
    expect(pendingReceipt.status).toBe(409);
    expect(await pendingReceipt.json()).toMatchObject({
      error: { code: "RECEIPT_UNAVAILABLE" },
    });

    const [wallet] = await db
      .select()
      .from(schema.wallets)
      .where(eq(schema.wallets.userId, user.id))
      .limit(1);
    const movement = await moveWalletToSalary(
      {
        userId: user.id,
        walletId: wallet!.id,
        amountMinor: 10_000,
        idempotencyKey: "w2s-receipt-reversal-1",
      },
      { enabled: true },
    );
    const reversed = await reverseLedgerTransaction({
      transactionId: movement.movement.id,
      idempotencyKey: "rev-receipt-1",
    });
    const reversalReceipt = await receiptGET(
      apiRequest(`/api/v1/transactions/${reversed.reversal.id}/receipt`, {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: reversed.reversal.id }) },
    );
    expect(reversalReceipt.status).toBe(409);
    expect(await reversalReceipt.json()).toMatchObject({
      error: { code: "RECEIPT_UNAVAILABLE" },
    });
  });
});

describe("account statements", () => {
  it("builds reconciling JSON, CSV and PDF statements for a date range and validates input", async () => {
    const { cookie } = await seedFullHistory();
    const other = await registerApiUser();

    const anonymous = await statementsGET(
      apiRequest("/api/v1/statements?from=2026-12-01&to=2026-12-31&format=json"),
    );
    expect(anonymous.status).toBe(401);

    const jsonRes = await statementsGET(
      apiRequest("/api/v1/statements?from=2026-12-02&to=2026-12-04&format=json", {
        cookies: cookie,
      }),
    );
    expect(jsonRes.status).toBe(200);
    const statement = (await jsonRes.json()).data;
    expect(statement.from).toBe("2026-12-02");
    expect(statement.to).toBe("2026-12-04");
    expect(statement.account).toMatchObject({
      name: "Ledger Reader",
      email: expect.stringContaining("@"),
    });
    expect(statement.transactions).toHaveLength(4);
    expect(
      statement.transactions.map(
        (transaction: { type: string; createdAt: string }) => ({
          type: transaction.type,
          createdAt: transaction.createdAt,
        }),
      ),
    ).toEqual([
      { type: "wallet_allocation", createdAt: "2026-12-02T10:00:00.000Z" },
      { type: "beneficiary_transfer", createdAt: "2026-12-03T10:00:00.000Z" },
      { type: "fee", createdAt: "2026-12-03T11:00:00.000Z" },
      { type: "wallet_to_salary", createdAt: "2026-12-04T10:00:00.000Z" },
    ]);
    expect(statement.summary).toMatchObject({
      from: "2026-12-02",
      to: "2026-12-04",
      currency: "NGN",
      transactionCount: 4,
      totalAmountMinor: 600_500,
      byType: [
        { type: "wallet_allocation", count: 1, amountMinor: 300_000 },
        { type: "beneficiary_transfer", count: 1, amountMinor: 200_000 },
        { type: "wallet_to_salary", count: 1, amountMinor: 100_000 },
        { type: "fee", count: 1, amountMinor: 500 },
      ],
      byStatus: [{ status: "succeeded", count: 4, amountMinor: 600_500 }],
    });

    const csvRes = await statementsGET(
      apiRequest("/api/v1/statements?from=2026-12-02&to=2026-12-04&format=csv", {
        cookies: cookie,
      }),
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(csvRes.headers.get("content-disposition")).toContain(
      'filename="paysplit-statement-2026-12-02-to-2026-12-04.csv"',
    );
    expect(csvRes.headers.get("x-statement-transaction-count")).toBe("4");
    expect(csvRes.headers.get("x-statement-total-minor")).toBe("600500");
    const csvRows = parseCsv(await csvRes.text());
    expect(csvRows[0]).toEqual([
      "Date",
      "Time (UTC)",
      "Reference",
      "Type",
      "Status",
      "Description",
      "Source",
      "Destination",
      "Amount (NGN)",
      "Currency",
      "Fee (NGN)",
      "Provider Reference",
      "Split Rule",
      "Split Execution",
    ]);
    expect(csvRows).toHaveLength(5);
    const header = csvRows[0]!;
    const amountIndex = header.indexOf("Amount (NGN)");
    const referenceIndex = header.indexOf("Reference");
    const parsedRows = csvRows.slice(1);
    const csvTotalMinor = parsedRows.reduce((sum, row) => {
      const [whole, fraction] = row[amountIndex]!.split(".");
      return sum + Number(whole) * 100 + Number(fraction);
    }, 0);
    expect(csvTotalMinor).toBe(statement.summary.totalAmountMinor);
    expect(parsedRows.map((row) => row[referenceIndex])).toEqual(
      statement.transactions.map(
        (transaction: { reference: string }) => transaction.reference,
      ),
    );
    expect(parsedRows[0]!.join(",")).toContain("Wallet allocation");
    expect(parsedRows[1]!.join(",")).toContain("Beneficiary transfer");
    expect(parsedRows[1]!.join(",")).toContain("Rent rule");
    expect(csvRows.join(",")).not.toContain("0123456789");

    const pdfRes = await statementsGET(
      apiRequest("/api/v1/statements?from=2026-12-02&to=2026-12-04&format=pdf", {
        cookies: cookie,
      }),
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toBe("application/pdf");
    expect(pdfRes.headers.get("content-disposition")).toContain(
      'filename="paysplit-statement-2026-12-02-to-2026-12-04.pdf"',
    );
    expect(pdfRes.headers.get("x-statement-transaction-count")).toBe("4");
    expect(pdfRes.headers.get("x-statement-total-minor")).toBe("600500");
    const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
    expect(Buffer.from(pdfBytes.slice(0, 5)).toString("utf8")).toBe("%PDF-");
    const pdf = await PDFDocument.load(pdfBytes);
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(pdf.getTitle()).toBe("PaySplit statement 2026-12-02 to 2026-12-04");

    const emptyJsonRes = await statementsGET(
      apiRequest("/api/v1/statements?from=2026-11-01&to=2026-11-30&format=json", {
        cookies: cookie,
      }),
    );
    const emptyStatement = (await emptyJsonRes.json()).data;
    expect(emptyStatement.transactions).toEqual([]);
    expect(emptyStatement.summary).toMatchObject({
      transactionCount: 0,
      totalAmountMinor: 0,
      byType: [],
      byStatus: [],
    });

    const emptyCsvRes = await statementsGET(
      apiRequest("/api/v1/statements?from=2026-11-01&to=2026-11-30&format=csv", {
        cookies: cookie,
      }),
    );
    expect(parseCsv(await emptyCsvRes.text())).toHaveLength(1);

    const emptyPdfRes = await statementsGET(
      apiRequest("/api/v1/statements?from=2026-11-01&to=2026-11-30&format=pdf", {
        cookies: cookie,
      }),
    );
    expect(emptyPdfRes.status).toBe(200);
    expect(
      (await PDFDocument.load(new Uint8Array(await emptyPdfRes.arrayBuffer())))
        .getPageCount(),
    ).toBeGreaterThanOrEqual(1);

    const fullYearRes = await statementsGET(
      apiRequest("/api/v1/statements?from=2026-01-01&to=2026-12-31&format=json", {
        cookies: cookie,
      }),
    );
    const fullYear = (await fullYearRes.json()).data;
    expect(fullYear.summary.transactionCount).toBe(6);
    expect(fullYear.summary.totalAmountMinor).toBe(1_650_500);

    const otherStatementRes = await statementsGET(
      apiRequest("/api/v1/statements?from=2026-12-02&to=2026-12-04&format=json", {
        cookies: other.cookie,
      }),
    );
    const otherStatement = (await otherStatementRes.json()).data;
    expect(otherStatement.transactions).toEqual([]);
    expect(otherStatement.summary.transactionCount).toBe(0);

    for (const query of [
      "format=json",
      "from=2026-12-01&format=json",
      "from=2026-12-05&to=2026-12-01&format=json",
      "from=2026-02-30&to=2026-03-01&format=json",
      "from=bad&to=2026-12-01&format=json",
      "from=2024-01-01&to=2025-12-31&format=json",
      "from=2026-12-01&to=2026-12-02&format=xlsx",
    ]) {
      const invalidRes = await statementsGET(
        apiRequest(`/api/v1/statements?${query}`, { cookies: cookie }),
      );
      expect(invalidRes.status).toBe(400);
      expect(await invalidRes.json()).toMatchObject({
        error: { code: "VALIDATION_ERROR" },
      });
    }
  });
});
