import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { GET as banksGET } from "@/app/api/v1/banks/route";
import { GET as resolveGET } from "@/app/api/v1/banks/resolve/route";
import { POST as transfersPOST } from "@/app/api/v1/transfers/route";
import { protectBeneficiaryAccountNumber } from "@/lib/beneficiaries/protection";
import * as schema from "@/lib/db/schema";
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
} from "@/lib/hepaid/transfers";
import {
  ensurePlatformAccounts,
  ensureUserSalaryAccount,
} from "@/lib/ledger/accounts";
import { postLedgerTransaction } from "@/lib/ledger/posting";
import { createTestDb } from "./helpers/db";
import {
  apiRequest,
  registerVerifiedUser,
  type VerifiedUser,
} from "./helpers/auth";

const { db, client } = createTestDb();
const createdUserIds: string[] = [];

function banksRequest(query = "", cookie?: string) {
  return banksGET(
    apiRequest(`/api/v1/banks${query}`, { cookies: cookie }),
  );
}

function resolveRequest(query: string, cookie?: string) {
  return resolveGET(
    apiRequest(`/api/v1/banks/resolve${query}`, { cookies: cookie }),
  );
}

function createTransferRequest(body: unknown, cookie?: string) {
  return transfersPOST(
    apiRequest("/api/v1/transfers", {
      method: "POST",
      body,
      cookies: cookie,
    }),
  );
}

function makeProvider(handlers: {
  listBanks?: (currency?: string) => Promise<HePaidBank[]> | HePaidBank[];
  resolve?: (input: {
    bankCode: string;
    accountNumber: string;
    currency?: string;
  }) => Promise<HePaidResolvedBankAccount> | HePaidResolvedBankAccount;
  create?: (
    input: HePaidCreateTransferInput,
    idempotencyKey: string,
  ) => Promise<HePaidTransfer> | HePaidTransfer;
} = {}) {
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
  };

  function transferDto(input: HePaidCreateTransferInput): HePaidTransfer {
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
    };
  }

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
      return transferDto(input);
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

async function approveUser(user: VerifiedUser) {
  await db
    .insert(schema.userProfiles)
    .values({
      userId: user.user.id,
      countryCode: "NG",
      phone: "08012345678",
      phoneE164: "+2348012345678",
      kycStatus: "approved",
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: schema.userProfiles.userId,
      set: { kycStatus: "approved", updatedAt: new Date() },
    });
}

async function createAllocationFixture(
  user: VerifiedUser,
  options: { allocatedMinor?: number; balanceMinor?: number } = {},
) {
  const allocatedMinor = options.allocatedMinor ?? 200_000;
  const balanceMinor = options.balanceMinor ?? 1_000_000;
  const userId = user.user.id;
  const now = new Date();

  const platform = await ensurePlatformAccounts();
  const salary = await ensureUserSalaryAccount(userId);
  await postLedgerTransaction({
    reference: `sal:transfer-api:${randomUUID()}`,
    idempotencyKey: `sal:transfer-api:${randomUUID()}`,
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
      value: allocatedMinor,
      priority: 1,
      status: "active",
      activatedAt: now,
    })
    .returning();
  const reference = `split:test:${randomUUID()}`;
  const [execution] = await db
    .insert(schema.splitExecutions)
    .values({
      userId,
      trigger: "manual",
      reference,
      idempotencyKey: reference,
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
      status: "pending",
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return { allocationId: allocation.id, allocatedMinor };
}

async function cleanupFixtures() {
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

let user: VerifiedUser;

beforeEach(async () => {
  user = await registerVerifiedUser(db);
  createdUserIds.push(user.user.id);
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

describe("transfer API", () => {
  it("rejects unauthenticated bank list, account resolution and transfer requests", async () => {
    const banks = await banksRequest();
    expect(banks.status).toBe(401);
    const resolve = await resolveRequest(
      "?bankCode=058&accountNumber=0123456789",
    );
    expect(resolve.status).toBe(401);
    const transfer = await createTransferRequest({ allocationId: randomUUID() });
    expect(transfer.status).toBe(401);
    const body = await transfer.json();
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("lists banks, validates currency and maps provider failures", async () => {
    const { provider, calls } = makeProvider();
    setHePaidProvider(provider);

    const res = await banksRequest("", user.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: {
        banks: [{ code: "058", name: "GTBank", logoUrl: null }],
      },
    });
    expect(calls.listBanks).toEqual(["NGN"]);

    const invalid = await banksRequest("?currency=NGN1", user.cookie);
    expect(invalid.status).toBe(400);
    const invalidBody = await invalid.json();
    expect(invalidBody.error).toMatchObject({
      code: "VALIDATION_ERROR",
      fields: { currency: expect.any(String) },
    });
    expect(calls.listBanks).toHaveLength(1);

    setHePaidProvider(
      makeProvider({
        listBanks() {
          throw new HePaidError("rate_limited", "Slow down.", {
            status: 429,
            retryable: true,
            retryAfterSeconds: 30,
          });
        },
      }).provider,
    );
    const unavailable = await banksRequest("", user.cookie);
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("retry-after")).toBe("30");
    expect((await unavailable.json()).error).toMatchObject({
      code: "BANK_LIST_UNAVAILABLE",
    });
  });

  it("resolves an account for name enquiry and maps validation and business errors", async () => {
    const { provider, calls } = makeProvider();
    setHePaidProvider(provider);

    const res = await resolveRequest(
      "?bankCode=058&accountNumber=0123456789&currency=ngn",
      user.cookie,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: {
        account: {
          bankCode: "058",
          bankName: "GTBank",
          accountName: "ADA OBI",
          accountNumberMasked: "••••••6789",
        },
      },
    });
    expect(calls.resolve).toEqual([
      { bankCode: "058", accountNumber: "0123456789", currency: "NGN" },
    ]);

    const badBank = await resolveRequest(
      "?bankCode=&accountNumber=0123456789",
      user.cookie,
    );
    expect(badBank.status).toBe(400);
    expect((await badBank.json()).error).toMatchObject({
      code: "VALIDATION_ERROR",
      fields: { bankCode: expect.any(String) },
    });

    const badAccount = await resolveRequest(
      "?bankCode=058&accountNumber=12345",
      user.cookie,
    );
    expect(badAccount.status).toBe(400);
    expect((await badAccount.json()).error).toMatchObject({
      code: "VALIDATION_ERROR",
      fields: { accountNumber: expect.any(String) },
    });
    expect(calls.resolve).toHaveLength(1);

    setHePaidProvider(
      makeProvider({
        resolve() {
          throw new HePaidError("invalid_recipient", "No such account.", {
            status: 422,
          });
        },
      }).provider,
    );
    const unresolved = await resolveRequest(
      "?bankCode=058&accountNumber=0123456789",
      user.cookie,
    );
    expect(unresolved.status).toBe(422);
    expect((await unresolved.json()).error).toMatchObject({
      code: "ACCOUNT_RESOLUTION_FAILED",
    });

    setHePaidProvider(
      makeProvider({
        resolve() {
          throw new HePaidError("timeout", "Timed out.", {
            retryable: true,
          });
        },
      }).provider,
    );
    const timeout = await resolveRequest(
      "?bankCode=058&accountNumber=0123456789",
      user.cookie,
    );
    expect(timeout.status).toBe(503);
    expect((await timeout.json()).error).toMatchObject({
      code: "ACCOUNT_RESOLUTION_UNAVAILABLE",
    });
  });

  it("initiates one transfer per allocation, gates KYC and hides another user's allocation", async () => {
    const { provider, calls } = makeProvider();
    setHePaidProvider(provider);

    const fixture = await createAllocationFixture(user);

    const unverified = await createTransferRequest(
      { allocationId: fixture.allocationId },
      user.cookie,
    );
    expect(unverified.status).toBe(403);
    expect((await unverified.json()).error.code).toBe("KYC_NOT_APPROVED");
    expect(calls.create).toHaveLength(0);

    await approveUser(user);

    const missing = await createTransferRequest({}, user.cookie);
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toMatchObject({
      code: "VALIDATION_ERROR",
      fields: { allocationId: expect.any(String) },
    });

    const other = await registerVerifiedUser(db);
    createdUserIds.push(other.user.id);
    const hidden = await createTransferRequest(
      { allocationId: fixture.allocationId },
      other.cookie,
    );
    expect(hidden.status).toBe(404);
    expect((await hidden.json()).error.code).toBe("NOT_FOUND");
    expect(calls.create).toHaveLength(0);

    const created = await createTransferRequest(
      { allocationId: fixture.allocationId },
      user.cookie,
    );
    expect(created.status).toBe(201);
    const createdBody = await created.json();
    expect(createdBody.data.transfer).toMatchObject({
      allocationId: fixture.allocationId,
      providerReference: `trf:${fixture.allocationId}`,
      status: "pending",
      amountMinor: fixture.allocatedMinor,
      feeMinor: 5_000,
    });
    expect(calls.create).toHaveLength(1);
    expect(calls.create[0].idempotencyKey).toBe(
      `trf:${fixture.allocationId}`,
    );

    const replay = await createTransferRequest(
      { allocationId: fixture.allocationId },
      user.cookie,
    );
    expect(replay.status).toBe(200);
    const replayBody = await replay.json();
    expect(replayBody.data.transfer.id).toBe(createdBody.data.transfer.id);
    expect(replayBody.data.transfer.status).toBe("pending");
    expect(calls.create).toHaveLength(1);

    const transfers = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.userId, user.user.id));
    expect(transfers).toHaveLength(1);

    const broke = await registerVerifiedUser(db);
    createdUserIds.push(broke.user.id);
    await approveUser(broke);
    const insufficient = await createAllocationFixture(broke, {
      balanceMinor: 50_000,
      allocatedMinor: 200_000,
    });
    const poor = await createTransferRequest(
      { allocationId: insufficient.allocationId },
      broke.cookie,
    );
    expect(poor.status).toBe(409);
    expect((await poor.json()).error).toMatchObject({
      code: "INSUFFICIENT_FUNDS",
    });
    expect(calls.create).toHaveLength(1);
  });
});
