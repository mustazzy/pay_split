import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import {
  GET as walletsGET,
  POST as walletsPOST,
} from "@/app/api/v1/wallets/route";
import {
  DELETE as walletDELETE,
  GET as walletGET,
  PATCH as walletPATCH,
} from "@/app/api/v1/wallets/[id]/route";
import * as schema from "@/lib/db/schema";
import {
  ensurePlatformAccounts,
  ensureUserSalaryAccount,
  getLedgerAccountByCode,
} from "@/lib/ledger/accounts";
import { userWalletAccountCode } from "@/lib/ledger/constants";
import { postLedgerTransaction } from "@/lib/ledger/posting";
import { createTestDb, expectPgError } from "./helpers/db";
import {
  apiRequest,
  registerVerifiedUser,
  type VerifiedUser,
} from "./helpers/auth";

const { db, client } = createTestDb();
const createdUserIds = new Set<string>();
const createdWalletIds = new Set<string>();

async function createUser(): Promise<VerifiedUser> {
  const user = await registerVerifiedUser(db);
  createdUserIds.add(user.user.id);
  return user;
}

function listWalletsRequest(cookie?: string) {
  return walletsGET(apiRequest("/api/v1/wallets", { cookies: cookie }));
}

function createWalletRequest(cookie: string | undefined, body: unknown) {
  return walletsPOST(
    apiRequest("/api/v1/wallets", {
      method: "POST",
      body,
      cookies: cookie,
    }),
  );
}

function createWalletRawRequest(cookie: string, rawBody: string) {
  return walletsPOST(
    apiRequest("/api/v1/wallets", {
      method: "POST",
      rawBody,
      cookies: cookie,
    }),
  );
}

function getWalletRequest(
  cookie: string | undefined,
  walletId: string,
  query = "",
) {
  return walletGET(
    apiRequest(`/api/v1/wallets/${walletId}${query}`, { cookies: cookie }),
    { params: Promise.resolve({ id: walletId }) },
  );
}

function patchWalletRequest(
  cookie: string | undefined,
  walletId: string,
  body: unknown,
) {
  return walletPATCH(
    apiRequest(`/api/v1/wallets/${walletId}`, {
      method: "PATCH",
      body,
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: walletId }) },
  );
}

function deleteWalletRequest(cookie: string | undefined, walletId: string) {
  return walletDELETE(
    apiRequest(`/api/v1/wallets/${walletId}`, {
      method: "DELETE",
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: walletId }) },
  );
}

async function createWallet(
  cookie: string,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; [key: string]: unknown }> {
  const response = await createWalletRequest(cookie, {
    name: "Rent",
    category: "rent",
    ...overrides,
  });
  expect(response.status).toBe(201);
  const wallet = (await response.json()).data.wallet as {
    id: string;
    [key: string]: unknown;
  };
  createdWalletIds.add(wallet.id);
  return wallet;
}

async function seedSalaryAndWalletAllocation(
  userId: string,
  walletId: string,
  options: { salaryMinor?: number; allocationMinor?: number } = {},
) {
  const salaryMinor = options.salaryMinor ?? 200_000;
  const allocationMinor = options.allocationMinor ?? 60_000;
  const platform = await ensurePlatformAccounts();
  const salary = await ensureUserSalaryAccount(userId);
  const walletAccount = await getLedgerAccountByCode(
    userWalletAccountCode(walletId),
  );
  if (!walletAccount) throw new Error("Wallet ledger account missing");

  await postLedgerTransaction({
    reference: `sal:wallet-api:${randomUUID()}`,
    idempotencyKey: `sal:wallet-api:${randomUUID()}`,
    type: "salary_received",
    status: "succeeded",
    userId,
    amountMinor: salaryMinor,
    entries: [
      {
        accountId: platform.platform_cash.id,
        direction: "debit",
        amountMinor: salaryMinor,
      },
      {
        accountId: salary.id,
        direction: "credit",
        amountMinor: salaryMinor,
      },
    ],
  });

  if (allocationMinor > 0) {
    await postLedgerTransaction({
      reference: `alloc:wallet-api:${randomUUID()}`,
      idempotencyKey: `alloc:wallet-api:${randomUUID()}`,
      type: "wallet_allocation",
      status: "succeeded",
      userId,
      amountMinor: allocationMinor,
      entries: [
        {
          accountId: salary.id,
          direction: "debit",
          amountMinor: allocationMinor,
        },
        {
          accountId: walletAccount.id,
          direction: "credit",
          amountMinor: allocationMinor,
        },
      ],
    });
  }

  return { platform, salary, walletAccount };
}

async function insertRule(
  userId: string,
  walletId: string,
  overrides: Partial<typeof schema.splitRules.$inferInsert> = {},
) {
  const [rule] = await db
    .insert(schema.splitRules)
    .values({
      userId,
      name: "Rent rule",
      destinationType: "wallet",
      walletId,
      method: "fixed",
      value: 50_000,
      priority: 1,
      status: "active",
      activatedAt: new Date(),
      ...overrides,
    })
    .returning();
  return rule;
}

async function cleanupFixtures() {
  const userIds = [...createdUserIds];
  const walletIds = [...createdWalletIds];
  if (userIds.length === 0 && walletIds.length === 0) return;

  await db.execute(
    sql`ALTER TABLE "ledger_entries" DISABLE TRIGGER "ledger_entries_no_update_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "ledger_entries" DISABLE TRIGGER "ledger_entries_balance_check"`,
  );
  await db.execute(
    sql`ALTER TABLE "wallets" DISABLE TRIGGER "wallets_no_hard_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "split_rules" DISABLE TRIGGER "split_rules_no_hard_delete"`,
  );

  try {
    if (userIds.length > 0) {
      const transactions = await db
        .select({ id: schema.ledgerTransactions.id })
        .from(schema.ledgerTransactions)
        .where(inArray(schema.ledgerTransactions.userId, userIds));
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
        .where(inArray(schema.ledgerTransactions.userId, userIds));
      await db
        .delete(schema.splitRules)
        .where(inArray(schema.splitRules.userId, userIds));
      await db
        .delete(schema.auditLogs)
        .where(inArray(schema.auditLogs.actorId, userIds));
    }

    if (walletIds.length > 0) {
      await db
        .delete(schema.wallets)
        .where(inArray(schema.wallets.id, walletIds));
    }

    await db.delete(schema.ledgerAccounts).where(
      or(
        walletIds.length > 0
          ? and(
              eq(schema.ledgerAccounts.ownerType, "wallet"),
              inArray(schema.ledgerAccounts.ownerId, walletIds),
            )
          : sql`false`,
        userIds.length > 0
          ? and(
              eq(schema.ledgerAccounts.ownerType, "user"),
              inArray(schema.ledgerAccounts.ownerId, userIds),
            )
          : sql`false`,
      ),
    );

    if (userIds.length > 0) {
      await db
        .delete(schema.userProfiles)
        .where(inArray(schema.userProfiles.userId, userIds));
      await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    }
  } finally {
    await db.execute(
      sql`ALTER TABLE "split_rules" ENABLE TRIGGER "split_rules_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "wallets" ENABLE TRIGGER "wallets_no_hard_delete"`,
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
  createdUserIds.clear();
  createdWalletIds.clear();
});

afterAll(async () => {
  await cleanupFixtures();
  await client.end({ timeout: 5 });
});

describe("wallets API", () => {
  it("requires authentication for every wallet endpoint", async () => {
    const id = randomUUID();

    const list = await listWalletsRequest();
    expect(list.status).toBe(401);
    expect((await list.json()).error.code).toBe("UNAUTHORIZED");

    const create = await createWalletRequest(undefined, {
      name: "Rent",
      category: "rent",
    });
    expect(create.status).toBe(401);

    const detail = await getWalletRequest(undefined, id);
    expect(detail.status).toBe(401);

    const patch = await patchWalletRequest(undefined, id, { name: "New" });
    expect(patch.status).toBe(401);

    const remove = await deleteWalletRequest(undefined, id);
    expect(remove.status).toBe(401);
  });

  it("creates a wallet at zero balance and links it to the authenticated user", async () => {
    const user = await createUser();

    const response = await createWalletRequest(user.cookie, {
      name: "  Rent  ",
      category: "rent",
      targetAmountMinor: 120_000,
      description: "  Monthly rent  ",
    });
    expect(response.status).toBe(201);
    const body = await response.json();
    const wallet = body.data.wallet;
    createdWalletIds.add(wallet.id);

    expect(wallet).toMatchObject({
      name: "Rent",
      category: "rent",
      targetAmountMinor: 120_000,
      description: "Monthly rent",
      currency: "NGN",
      balance: {
        currency: "NGN",
        postedBalanceMinor: 0,
        pendingHoldMinor: 0,
        availableBalanceMinor: 0,
      },
      targetProgress: {
        targetAmountMinor: 120_000,
        currentAmountMinor: 0,
        remainingAmountMinor: 120_000,
        percentComplete: 0,
      },
      linkedRule: null,
      totalAllocatedMinor: 0,
      totalMovedBackMinor: 0,
      pendingTransactionCount: 0,
      activity: [],
    });
    expect(wallet.userId).toBeUndefined();

    const [row] = await db
      .select()
      .from(schema.wallets)
      .where(eq(schema.wallets.id, wallet.id));
    expect(row.userId).toBe(user.user.id);
    expect(row.deletedAt).toBeNull();

    const account = await getLedgerAccountByCode(
      userWalletAccountCode(wallet.id),
    );
    expect(account).toMatchObject({
      ownerType: "wallet",
      ownerId: wallet.id,
      currency: "NGN",
    });

    const minimal = await createWalletRequest(user.cookie, {
      name: "Savings",
      category: "savings",
    });
    expect(minimal.status).toBe(201);
    const minimalWallet = (await minimal.json()).data.wallet;
    createdWalletIds.add(minimalWallet.id);
    expect(minimalWallet.targetAmountMinor).toBeNull();
    expect(minimalWallet.description).toBeNull();
    expect(minimalWallet.targetProgress).toBeNull();
    expect(minimalWallet.balance.postedBalanceMinor).toBe(0);
  });

  it("rejects invalid wallet creation payloads", async () => {
    const user = await createUser();

    const cases: Array<{
      body: unknown;
      field: string;
    }> = [
      { body: {}, field: "name" },
      { body: { name: "   ", category: "savings" }, field: "name" },
      { body: { name: "Rent", category: "crypto" }, field: "category" },
      {
        body: { name: "Rent", category: "rent", targetAmountMinor: 0 },
        field: "targetAmountMinor",
      },
      {
        body: { name: "Rent", category: "rent", targetAmountMinor: -500 },
        field: "targetAmountMinor",
      },
      {
        body: { name: "Rent", category: "rent", targetAmountMinor: 10.5 },
        field: "targetAmountMinor",
      },
      {
        body: {
          name: "Rent",
          category: "rent",
          description: "x".repeat(501),
        },
        field: "description",
      },
    ];

    for (const testCase of cases) {
      const response = await createWalletRequest(user.cookie, testCase.body);
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.code).toBe("VALIDATION_ERROR");
      expect(body.error.fields[testCase.field]).toBeTruthy();
    }

    const malformed = await createWalletRawRequest(user.cookie, "{");
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe("INVALID_JSON");

    const rows = await db
      .select()
      .from(schema.wallets)
      .where(eq(schema.wallets.userId, user.user.id));
    expect(rows).toHaveLength(0);
  });

  it("lists only the user's active wallets and hides other users' wallets", async () => {
    const owner = await createUser();
    const other = await createUser();

    const active = await createWallet(owner.cookie, {
      name: "Rent",
      category: "rent",
      targetAmountMinor: 100_000,
    });
    const removed = await createWallet(owner.cookie, {
      name: "Old wallet",
      category: "other",
    });
    await createWallet(other.cookie, { name: "Travel", category: "travel" });

    const rule = await insertRule(owner.user.id, active.id);
    const deleteResponse = await deleteWalletRequest(owner.cookie, removed.id);
    expect(deleteResponse.status).toBe(200);

    const listResponse = await listWalletsRequest(owner.cookie);
    expect(listResponse.status).toBe(200);
    const { wallets } = (await listResponse.json()).data;
    expect(wallets).toHaveLength(1);
    expect(wallets[0]).toMatchObject({
      id: active.id,
      name: "Rent",
      balance: { postedBalanceMinor: 0 },
      linkedRule: {
        id: rule.id,
        name: "Rent rule",
        method: "fixed",
        value: 50_000,
        priority: 1,
        status: "active",
      },
    });
    expect(wallets[0].activity).toBeUndefined();

    const otherList = await listWalletsRequest(other.cookie);
    expect(otherList.status).toBe(200);
    const otherWallets = (await otherList.json()).data.wallets;
    expect(otherWallets).toHaveLength(1);
    expect(otherWallets[0].name).toBe("Travel");
    expect(otherWallets[0].linkedRule).toBeNull();

    const forbiddenDetail = await getWalletRequest(other.cookie, active.id);
    expect(forbiddenDetail.status).toBe(404);
    expect((await forbiddenDetail.json()).error.code).toBe("WALLET_NOT_FOUND");

    const forbiddenPatch = await patchWalletRequest(other.cookie, active.id, {
      name: "Hijacked",
    });
    expect(forbiddenPatch.status).toBe(404);

    const forbiddenDelete = await deleteWalletRequest(other.cookie, active.id);
    expect(forbiddenDelete.status).toBe(404);

    const [unchanged] = await db
      .select()
      .from(schema.wallets)
      .where(eq(schema.wallets.id, active.id));
    expect(unchanged.name).toBe("Rent");
    expect(unchanged.deletedAt).toBeNull();
  });

  it("returns wallet detail with ledger balances, totals, target progress, linked rule and activity", async () => {
    const user = await createUser();
    const wallet = await createWallet(user.cookie, {
      name: "Rent",
      category: "rent",
      targetAmountMinor: 100_000,
    });
    const rule = await insertRule(user.user.id, wallet.id);

    const { salary, walletAccount } = await seedSalaryAndWalletAllocation(
      user.user.id,
      wallet.id,
      { salaryMinor: 200_000, allocationMinor: 60_000 },
    );

    await postLedgerTransaction({
      reference: `w2s:wallet-api:${randomUUID()}`,
      idempotencyKey: `w2s:wallet-api:${randomUUID()}`,
      type: "wallet_to_salary",
      status: "succeeded",
      userId: user.user.id,
      amountMinor: 20_000,
      metadata: { walletId: wallet.id },
      entries: [
        {
          accountId: walletAccount.id,
          direction: "debit",
          amountMinor: 20_000,
        },
        {
          accountId: salary.id,
          direction: "credit",
          amountMinor: 20_000,
        },
      ],
    });

    await postLedgerTransaction({
      reference: `w2s-pending:wallet-api:${randomUUID()}`,
      idempotencyKey: `w2s-pending:wallet-api:${randomUUID()}`,
      type: "wallet_to_salary",
      status: "pending",
      userId: user.user.id,
      amountMinor: 5_000,
      metadata: { walletId: wallet.id },
      entries: [
        {
          accountId: walletAccount.id,
          direction: "debit",
          amountMinor: 5_000,
        },
        {
          accountId: salary.id,
          direction: "credit",
          amountMinor: 5_000,
        },
      ],
    });

    const response = await getWalletRequest(user.cookie, wallet.id);
    expect(response.status).toBe(200);
    const detail = (await response.json()).data.wallet;

    expect(detail).toMatchObject({
      id: wallet.id,
      name: "Rent",
      category: "rent",
      targetAmountMinor: 100_000,
      balance: {
        currency: "NGN",
        postedBalanceMinor: 40_000,
        pendingHoldMinor: 5_000,
        availableBalanceMinor: 35_000,
      },
      targetProgress: {
        targetAmountMinor: 100_000,
        currentAmountMinor: 40_000,
        remainingAmountMinor: 60_000,
        percentComplete: 40,
      },
      totalAllocatedMinor: 60_000,
      totalMovedBackMinor: 20_000,
      pendingTransactionCount: 1,
      linkedRule: {
        id: rule.id,
        name: "Rent rule",
        method: "fixed",
        value: 50_000,
        priority: 1,
        status: "active",
      },
    });

    expect(detail.activity).toHaveLength(3);
    expect(detail.activity[0]).toMatchObject({
      type: "wallet_to_salary",
      status: "pending",
      direction: "debit",
      amountMinor: 5_000,
    });
    expect(detail.activity[1]).toMatchObject({
      type: "wallet_to_salary",
      status: "succeeded",
      direction: "debit",
      amountMinor: 20_000,
    });
    expect(detail.activity[2]).toMatchObject({
      type: "wallet_allocation",
      status: "succeeded",
      direction: "credit",
      amountMinor: 60_000,
    });

    const limited = await getWalletRequest(
      user.cookie,
      wallet.id,
      "?activityLimit=1",
    );
    expect(limited.status).toBe(200);
    expect((await limited.json()).data.wallet.activity).toHaveLength(1);

    const listResponse = await listWalletsRequest(user.cookie);
    const listed = (await listResponse.json()).data.wallets[0];
    expect(listed).toMatchObject({
      id: wallet.id,
      balance: {
        postedBalanceMinor: 40_000,
        pendingHoldMinor: 5_000,
        availableBalanceMinor: 35_000,
      },
      targetProgress: {
        currentAmountMinor: 40_000,
        percentComplete: 40,
      },
      linkedRule: { id: rule.id },
    });
  });

  it("edits supported wallet details and removes optional fields", async () => {
    const user = await createUser();
    const wallet = await createWallet(user.cookie, {
      name: "Rent",
      category: "rent",
      targetAmountMinor: 100_000,
      description: "Initial",
    });

    const updatedResponse = await patchWalletRequest(
      user.cookie,
      wallet.id,
      {
        name: "Bills",
        category: "bills",
        targetAmountMinor: 250_000,
        description: "Updated description",
      },
    );
    expect(updatedResponse.status).toBe(200);
    const updated = (await updatedResponse.json()).data.wallet;
    expect(updated).toMatchObject({
      name: "Bills",
      category: "bills",
      targetAmountMinor: 250_000,
      description: "Updated description",
      targetProgress: {
        targetAmountMinor: 250_000,
        currentAmountMinor: 0,
        remainingAmountMinor: 250_000,
        percentComplete: 0,
      },
      balance: { postedBalanceMinor: 0 },
    });

    const clearedResponse = await patchWalletRequest(
      user.cookie,
      wallet.id,
      { targetAmountMinor: null, description: "   " },
    );
    expect(clearedResponse.status).toBe(200);
    const cleared = (await clearedResponse.json()).data.wallet;
    expect(cleared.name).toBe("Bills");
    expect(cleared.category).toBe("bills");
    expect(cleared.targetAmountMinor).toBeNull();
    expect(cleared.description).toBeNull();
    expect(cleared.targetProgress).toBeNull();

    const emptyPatch = await patchWalletRequest(user.cookie, wallet.id, {});
    expect(emptyPatch.status).toBe(400);
    expect((await emptyPatch.json()).error.code).toBe("VALIDATION_ERROR");

    const invalidTarget = await patchWalletRequest(user.cookie, wallet.id, {
      targetAmountMinor: 0,
    });
    expect(invalidTarget.status).toBe(400);
    expect((await invalidTarget.json()).error.fields.targetAmountMinor).toBeTruthy();

    const invalidCategory = await patchWalletRequest(user.cookie, wallet.id, {
      category: "not-a-category",
    });
    expect(invalidCategory.status).toBe(400);
    expect((await invalidCategory.json()).error.fields.category).toBeTruthy();

    const missing = await patchWalletRequest(user.cookie, randomUUID(), {
      name: "Nope",
    });
    expect(missing.status).toBe(404);
    expect((await missing.json()).error.code).toBe("WALLET_NOT_FOUND");

    const invalidId = await patchWalletRequest(user.cookie, "not-a-uuid", {
      name: "Nope",
    });
    expect(invalidId.status).toBe(400);
    expect((await invalidId.json()).error.fields.walletId).toBeTruthy();

    const invalidGet = await getWalletRequest(user.cookie, "not-a-uuid");
    expect(invalidGet.status).toBe(400);
  });

  it("enforces one live split rule per wallet and exposes the linked rule", async () => {
    const user = await createUser();
    const wallet = await createWallet(user.cookie);
    const rule = await insertRule(user.user.id, wallet.id);

    const second = insertRule(user.user.id, wallet.id, {
      name: "Duplicate rule",
      priority: 2,
    });
    await expectPgError(second, {
      code: "23505",
      message: /split_rules_one_rule_per_wallet_uidx/,
    });

    const detail = await getWalletRequest(user.cookie, wallet.id);
    expect(detail.status).toBe(200);
    expect((await detail.json()).data.wallet.linkedRule).toMatchObject({
      id: rule.id,
      name: "Rent rule",
    });

    await db
      .update(schema.splitRules)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.splitRules.id, rule.id));
    const replacement = await insertRule(user.user.id, wallet.id, {
      name: "Replacement rule",
      priority: 3,
    });

    const afterReplacement = await getWalletRequest(user.cookie, wallet.id);
    expect((await afterReplacement.json()).data.wallet.linkedRule).toMatchObject({
      id: replacement.id,
      name: "Replacement rule",
    });
  });

  it("rejects deleting a wallet that still has a non-zero balance", async () => {
    const user = await createUser();
    const wallet = await createWallet(user.cookie);
    await seedSalaryAndWalletAllocation(user.user.id, wallet.id, {
      salaryMinor: 50_000,
      allocationMinor: 10_000,
    });

    const response = await deleteWalletRequest(user.cookie, wallet.id);
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("WALLET_HAS_BALANCE");

    const [row] = await db
      .select()
      .from(schema.wallets)
      .where(eq(schema.wallets.id, wallet.id));
    expect(row.deletedAt).toBeNull();

    const detail = await getWalletRequest(user.cookie, wallet.id);
    expect(detail.status).toBe(200);
  });

  it("rejects deleting a wallet with pending transactions even when posted balance is zero", async () => {
    const user = await createUser();
    const wallet = await createWallet(user.cookie);
    const { salary, walletAccount } =
      await seedSalaryAndWalletAllocation(user.user.id, wallet.id, {
        salaryMinor: 10_000,
        allocationMinor: 0,
      });

    await postLedgerTransaction({
      reference: `pending-alloc:wallet-api:${randomUUID()}`,
      idempotencyKey: `pending-alloc:wallet-api:${randomUUID()}`,
      type: "wallet_allocation",
      status: "pending",
      userId: user.user.id,
      amountMinor: 5_000,
      entries: [
        {
          accountId: salary.id,
          direction: "debit",
          amountMinor: 5_000,
        },
        {
          accountId: walletAccount.id,
          direction: "credit",
          amountMinor: 5_000,
        },
      ],
    });

    const response = await deleteWalletRequest(user.cookie, wallet.id);
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe(
      "WALLET_HAS_PENDING_TRANSACTIONS",
    );

    const [row] = await db
      .select()
      .from(schema.wallets)
      .where(eq(schema.wallets.id, wallet.id));
    expect(row.deletedAt).toBeNull();
  });

  it("rejects deleting a wallet with a linked rule, then soft-deletes it after the rule is removed", async () => {
    const user = await createUser();
    const wallet = await createWallet(user.cookie);
    const rule = await insertRule(user.user.id, wallet.id);

    const blocked = await deleteWalletRequest(user.cookie, wallet.id);
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).error.code).toBe("WALLET_HAS_LINKED_RULE");

    await db
      .update(schema.splitRules)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.splitRules.id, rule.id));

    const deleted = await deleteWalletRequest(user.cookie, wallet.id);
    expect(deleted.status).toBe(200);
    const deletedBody = await deleted.json();
    expect(deletedBody.data.wallet.id).toBe(wallet.id);
    expect(deletedBody.data.wallet.deletedAt).toBeTruthy();

    const detail = await getWalletRequest(user.cookie, wallet.id);
    expect(detail.status).toBe(404);
    expect((await detail.json()).error.code).toBe("WALLET_NOT_FOUND");

    const list = await listWalletsRequest(user.cookie);
    expect((await list.json()).data.wallets).toHaveLength(0);

    const [row] = await db
      .select()
      .from(schema.wallets)
      .where(eq(schema.wallets.id, wallet.id));
    expect(row).toBeTruthy();
    expect(row.deletedAt).not.toBeNull();

    const account = await getLedgerAccountByCode(
      userWalletAccountCode(wallet.id),
    );
    expect(account).toBeTruthy();

    const [audit] = await db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.entityId, wallet.id),
          eq(schema.auditLogs.action, "wallet.deleted"),
        ),
      );
    expect(audit).toBeTruthy();

    const secondDelete = await deleteWalletRequest(user.cookie, wallet.id);
    expect(secondDelete.status).toBe(404);
  });

  it("returns 400 for invalid wallet ids on detail and delete", async () => {
    const user = await createUser();

    const detail = await getWalletRequest(user.cookie, "invalid-id");
    expect(detail.status).toBe(400);
    expect((await detail.json()).error.fields.walletId).toBeTruthy();

    const remove = await deleteWalletRequest(user.cookie, "invalid-id");
    expect(remove.status).toBe(400);
    expect((await remove.json()).error.fields.walletId).toBeTruthy();
  });
});
