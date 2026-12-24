import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { POST as moveToSalaryPOST } from "@/app/api/v1/wallets/[id]/move-to-salary/route";
import * as schema from "@/lib/db/schema";
import { env } from "@/lib/env";
import {
  ensurePlatformAccounts,
  ensureUserSalaryAccount,
  ensureWalletAccount,
} from "@/lib/ledger/accounts";
import { postLedgerTransaction } from "@/lib/ledger/posting";
import { createTestDb } from "./helpers/db";
import {
  apiRequest,
  registerVerifiedUser,
  type VerifiedUser,
} from "./helpers/auth";

const { db, client } = createTestDb();
const createdUserIds = new Set<string>();
const createdWalletIds = new Set<string>();
const originalWalletToSalaryEnabled = env.WALLET_TO_SALARY_ENABLED;

async function approveKyc(userId: string) {
  await db
    .insert(schema.userProfiles)
    .values({
      userId,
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

async function createWalletFixture(
  userId: string,
  options: { salaryMinor?: number; walletMinor?: number } = {},
) {
  const salaryMinor = options.salaryMinor ?? 100_000;
  const walletMinor = options.walletMinor ?? 40_000;
  const platform = await ensurePlatformAccounts();
  const salary = await ensureUserSalaryAccount(userId);

  await postLedgerTransaction({
    reference: `sal:w2s-api:${randomUUID()}`,
    idempotencyKey: `sal:w2s-api:${randomUUID()}`,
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

  const [wallet] = await db
    .insert(schema.wallets)
    .values({ userId, name: "Rent", category: "rent" })
    .returning();
  createdWalletIds.add(wallet.id);
  const walletAccount = await ensureWalletAccount(wallet.id);

  if (walletMinor > 0) {
    await postLedgerTransaction({
      reference: `alloc:w2s-api:${randomUUID()}`,
      idempotencyKey: `alloc:w2s-api:${randomUUID()}`,
      type: "wallet_allocation",
      status: "succeeded",
      userId,
      amountMinor: walletMinor,
      entries: [
        {
          accountId: salary.id,
          direction: "debit",
          amountMinor: walletMinor,
        },
        {
          accountId: walletAccount.id,
          direction: "credit",
          amountMinor: walletMinor,
        },
      ],
    });
  }

  return { walletId: wallet.id, walletAccountId: walletAccount.id };
}

function moveRequest(
  walletId: string,
  options: {
    body?: unknown;
    rawBody?: string;
    cookie?: string;
    key?: string | null;
  } = {},
) {
  const headers: Record<string, string> = {};
  if (options.key !== undefined && options.key !== null) {
    headers["idempotency-key"] = options.key;
  }
  return moveToSalaryPOST(
    apiRequest(`/api/v1/wallets/${walletId}/move-to-salary`, {
      method: "POST",
      ...(options.rawBody !== undefined
        ? { rawBody: options.rawBody }
        : { body: options.body ?? {} }),
      cookies: options.cookie,
      headers,
    }),
    { params: Promise.resolve({ id: walletId }) },
  );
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

let user: VerifiedUser;

beforeEach(async () => {
  user = await registerVerifiedUser(db);
  createdUserIds.add(user.user.id);
  await approveKyc(user.user.id);
});

afterEach(async () => {
  env.WALLET_TO_SALARY_ENABLED = originalWalletToSalaryEnabled;
  await cleanupFixtures();
  createdUserIds.clear();
  createdWalletIds.clear();
});

afterAll(async () => {
  await cleanupFixtures();
  await client.end({ timeout: 5 });
});

describe("wallet to salary movement API", () => {
  it("rejects unauthenticated requests", async () => {
    const res = await moveRequest(randomUUID(), {
      body: { amountMinor: 1_000 },
      key: "unauth",
    });
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHORIZED");
  });

  it("validates wallet id, body, JSON and idempotency key", async () => {
    const walletId = randomUUID();

    const badWallet = await moveRequest("not-a-uuid", {
      body: { amountMinor: 1_000 },
      cookie: user.cookie,
      key: "valid-key",
    });
    expect(badWallet.status).toBe(400);
    expect((await badWallet.json()).error).toMatchObject({
      code: "VALIDATION_ERROR",
      fields: { walletId: expect.any(String) },
    });

    for (const body of [
      {},
      { amountMinor: 0 },
      { amountMinor: -5 },
      { amountMinor: 1.5 },
      { amountMinor: "1000" },
    ]) {
      const res = await moveRequest(walletId, {
        body,
        cookie: user.cookie,
        key: "valid-key",
      });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatchObject({
        code: "VALIDATION_ERROR",
        fields: { amountMinor: expect.any(String) },
      });
    }

    const invalidJson = await moveRequest(walletId, {
      rawBody: "{",
      cookie: user.cookie,
      key: "valid-key",
    });
    expect(invalidJson.status).toBe(400);
    expect((await invalidJson.json()).error.code).toBe("INVALID_JSON");

    const missingKey = await moveRequest(walletId, {
      body: { amountMinor: 1_000 },
      cookie: user.cookie,
    });
    expect(missingKey.status).toBe(400);
    expect((await missingKey.json()).error.code).toBe(
      "IDEMPOTENCY_KEY_REQUIRED",
    );

    const invalidKey = await moveRequest(walletId, {
      body: { amountMinor: 1_000 },
      cookie: user.cookie,
      key: "bad key",
    });
    expect(invalidKey.status).toBe(400);
    expect((await invalidKey.json()).error).toMatchObject({
      code: "VALIDATION_ERROR",
      fields: { idempotencyKey: expect.any(String) },
    });
  });

  it("moves funds, updates balances, replays the same key and rejects a changed payload", async () => {
    const fixture = await createWalletFixture(user.user.id);

    const created = await moveRequest(fixture.walletId, {
      body: { amountMinor: 15_000 },
      cookie: user.cookie,
      key: "api-move-1",
    });
    expect(created.status).toBe(201);
    const createdBody = await created.json();
    expect(createdBody.data).toMatchObject({
      movement: {
        type: "wallet_to_salary",
        status: "succeeded",
        amountMinor: 15_000,
        currency: "NGN",
        walletId: fixture.walletId,
        reference: `w2s:${user.user.id}:api-move-1`,
      },
      walletBalance: {
        walletId: fixture.walletId,
        postedBalanceMinor: 25_000,
        pendingHoldMinor: 0,
        availableBalanceMinor: 25_000,
      },
      salaryBalance: {
        postedBalanceMinor: 75_000,
        pendingHoldMinor: 0,
        availableBalanceMinor: 75_000,
      },
    });
    const movementId = createdBody.data.movement.id;

    const replay = await moveRequest(fixture.walletId, {
      body: { amountMinor: 15_000 },
      cookie: user.cookie,
      key: "api-move-1",
    });
    expect(replay.status).toBe(200);
    const replayBody = await replay.json();
    expect(replayBody.data.movement.id).toBe(movementId);
    expect(replayBody.data.walletBalance.postedBalanceMinor).toBe(25_000);
    expect(replayBody.data.salaryBalance.postedBalanceMinor).toBe(75_000);

    const conflict = await moveRequest(fixture.walletId, {
      body: { amountMinor: 16_000 },
      cookie: user.cookie,
      key: "api-move-1",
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
          eq(schema.ledgerTransactions.userId, user.user.id),
          eq(schema.ledgerTransactions.type, "wallet_to_salary"),
        ),
      );
    expect(movements).toHaveLength(1);
    const transfers = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.userId, user.user.id));
    expect(transfers).toHaveLength(0);
  });

  it("returns 403 for an unapproved KYC user", async () => {
    const fixture = await createWalletFixture(user.user.id);
    await db
      .update(schema.userProfiles)
      .set({ kycStatus: "pending_review", updatedAt: new Date() })
      .where(eq(schema.userProfiles.userId, user.user.id));

    const res = await moveRequest(fixture.walletId, {
      body: { amountMinor: 10_000 },
      cookie: user.cookie,
      key: "kyc-blocked",
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatchObject({
      code: "KYC_NOT_APPROVED",
      details: { kycStatus: "pending_review" },
    });

    const movements = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        and(
          eq(schema.ledgerTransactions.userId, user.user.id),
          eq(schema.ledgerTransactions.type, "wallet_to_salary"),
        ),
      );
    expect(movements).toHaveLength(0);
  });

  it("returns 409 for insufficient funds and 404 for another user's wallet", async () => {
    const fixture = await createWalletFixture(user.user.id);
    const other = await registerVerifiedUser(db);
    createdUserIds.add(other.user.id);
    await approveKyc(other.user.id);
    const otherFixture = await createWalletFixture(other.user.id);

    const insufficient = await moveRequest(fixture.walletId, {
      body: { amountMinor: 40_001 },
      cookie: user.cookie,
      key: "too-much",
    });
    expect(insufficient.status).toBe(409);
    expect((await insufficient.json()).error.code).toBe("INSUFFICIENT_FUNDS");

    const notMine = await moveRequest(otherFixture.walletId, {
      body: { amountMinor: 10_000 },
      cookie: user.cookie,
      key: "not-mine",
    });
    expect(notMine.status).toBe(404);
    expect((await notMine.json()).error.code).toBe("NOT_FOUND");
  });

  it("hides and rejects the capability when disabled in config", async () => {
    const fixture = await createWalletFixture(user.user.id);
    env.WALLET_TO_SALARY_ENABLED = false;

    const res = await moveRequest(fixture.walletId, {
      body: { amountMinor: 10_000 },
      cookie: user.cookie,
      key: "disabled",
    });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("WALLET_TO_SALARY_DISABLED");

    const movements = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        and(
          eq(schema.ledgerTransactions.userId, user.user.id),
          eq(schema.ledgerTransactions.type, "wallet_to_salary"),
        ),
      );
    expect(movements).toHaveLength(0);
  });
});
