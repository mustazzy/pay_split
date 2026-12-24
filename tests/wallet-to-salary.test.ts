import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import { KycEligibilityError } from "@/lib/kyc/eligibility";
import {
  ensurePlatformAccounts,
  ensureUserSalaryAccount,
  ensureWalletAccount,
} from "@/lib/ledger/accounts";
import { getAccountBalance } from "@/lib/ledger/balances";
import { postLedgerTransaction } from "@/lib/ledger/posting";
import { moveWalletToSalary } from "@/lib/wallets/move-to-salary";
import { createTestDb } from "./helpers/db";

const { db, client } = createTestDb();
const createdUserIds = new Set<string>();
const createdWalletIds = new Set<string>();
const EMAIL_PREFIX = "w2s-service-test-";

interface WalletFixtureOptions {
  kycApproved?: boolean;
  salaryMinor?: number;
  walletMinor?: number;
  pendingIncomingMinor?: number;
  pendingOutgoingMinor?: number;
  walletCurrency?: string;
  deleted?: boolean;
}

async function createFixture(options: WalletFixtureOptions = {}) {
  const userId = randomUUID();
  createdUserIds.add(userId);
  const now = new Date();

  await db.insert(schema.users).values({
    id: userId,
    email: `${EMAIL_PREFIX}${userId}@example.test`,
    firstName: "Wallet",
    lastName: "Tester",
    name: "Wallet Tester",
    emailVerified: true,
  });
  await db.insert(schema.userProfiles).values({
    userId,
    countryCode: "NG",
    phone: "08012345678",
    phoneE164: "+2348012345678",
    kycStatus: options.kycApproved === false ? "pending_review" : "approved",
    updatedAt: now,
  });

  const platform = await ensurePlatformAccounts();
  const salary = await ensureUserSalaryAccount(userId);
  const salaryMinor = options.salaryMinor ?? 100_000;
  if (salaryMinor > 0) {
    await postLedgerTransaction({
      reference: `sal:w2s-test:${randomUUID()}`,
      idempotencyKey: `sal:w2s-test:${randomUUID()}`,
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
  }

  const [wallet] = await db
    .insert(schema.wallets)
    .values({
      userId,
      name: "Rent",
      category: "rent",
      currency: options.walletCurrency ?? "NGN",
      ...(options.deleted ? { deletedAt: now } : {}),
    })
    .returning();
  createdWalletIds.add(wallet.id);
  const walletAccount = await ensureWalletAccount(wallet.id);

  const walletMinor = options.walletMinor ?? 40_000;
  if (walletMinor > 0) {
    await postLedgerTransaction({
      reference: `alloc:w2s-test:${randomUUID()}`,
      idempotencyKey: `alloc:w2s-test:${randomUUID()}`,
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

  if (options.pendingIncomingMinor) {
    await postLedgerTransaction({
      reference: `pending-in:w2s-test:${randomUUID()}`,
      idempotencyKey: `pending-in:w2s-test:${randomUUID()}`,
      type: "wallet_allocation",
      status: "pending",
      userId,
      amountMinor: options.pendingIncomingMinor,
      entries: [
        {
          accountId: salary.id,
          direction: "debit",
          amountMinor: options.pendingIncomingMinor,
        },
        {
          accountId: walletAccount.id,
          direction: "credit",
          amountMinor: options.pendingIncomingMinor,
        },
      ],
    });
  }

  if (options.pendingOutgoingMinor) {
    await postLedgerTransaction({
      reference: `pending-out:w2s-test:${randomUUID()}`,
      idempotencyKey: `pending-out:w2s-test:${randomUUID()}`,
      type: "beneficiary_transfer",
      status: "pending",
      userId,
      amountMinor: options.pendingOutgoingMinor,
      entries: [
        {
          accountId: walletAccount.id,
          direction: "debit",
          amountMinor: options.pendingOutgoingMinor,
        },
        {
          accountId: platform.beneficiary_payout.id,
          direction: "credit",
          amountMinor: options.pendingOutgoingMinor,
        },
      ],
    });
  }

  return {
    userId,
    walletId: wallet.id,
    walletAccountId: walletAccount.id,
    salaryAccountId: salary.id,
    platform,
  };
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

afterEach(async () => {
  await cleanupFixtures();
  createdUserIds.clear();
  createdWalletIds.clear();
});

afterAll(async () => {
  await cleanupFixtures();
  await client.end({ timeout: 5 });
});

describe("wallet to salary movement service", () => {
  it("moves available wallet funds to the salary account as an internal wallet_to_salary ledger transaction", async () => {
    const fixture = await createFixture();

    const result = await moveWalletToSalary({
      userId: fixture.userId,
      walletId: fixture.walletId,
      amountMinor: 15_000,
      idempotencyKey: "move-rent-1",
    });

    expect(result.created).toBe(true);
    expect(result.movement).toMatchObject({
      type: "wallet_to_salary",
      status: "succeeded",
      amountMinor: 15_000,
      currency: "NGN",
      walletId: fixture.walletId,
      reference: `w2s:${fixture.userId}:move-rent-1`,
    });
    expect(result.movement.postedAt).toBeTruthy();
    expect(result.walletBalance).toMatchObject({
      walletId: fixture.walletId,
      currency: "NGN",
      postedBalanceMinor: 25_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 25_000,
    });
    expect(result.salaryBalance).toMatchObject({
      currency: "NGN",
      postedBalanceMinor: 75_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 75_000,
    });

    const [transaction] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.id, result.movement.id));
    expect(transaction).toMatchObject({
      reference: `w2s:${fixture.userId}:move-rent-1`,
      idempotencyKey: `w2s:${fixture.userId}:move-rent-1`,
      type: "wallet_to_salary",
      status: "succeeded",
      userId: fixture.userId,
      amountMinor: 15_000,
      metadata: { walletId: fixture.walletId },
    });

    const entries = await db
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
      .where(eq(schema.ledgerEntries.transactionId, result.movement.id));
    expect(entries).toHaveLength(2);
    expect(entries).toEqual(
      expect.arrayContaining([
        {
          code: `user_wallet:${fixture.walletId}`,
          direction: "debit",
          amountMinor: 15_000,
        },
        {
          code: `user_salary:${fixture.userId}`,
          direction: "credit",
          amountMinor: 15_000,
        },
      ]),
    );

    const walletBalance = await getAccountBalance(fixture.walletAccountId);
    expect(walletBalance.availableBalanceMinor).toBe(25_000);
    const salaryBalance = await getAccountBalance(fixture.salaryAccountId);
    expect(salaryBalance.availableBalanceMinor).toBe(75_000);

    const transfers = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.userId, fixture.userId));
    expect(transfers).toHaveLength(0);

    const audits = await db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.actorId, fixture.userId),
          eq(schema.auditLogs.action, "wallet_to_salary.completed"),
        ),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      entityType: "ledger_transaction",
      entityId: result.movement.id,
    });
  });

  it("replays the same idempotent request without moving funds twice", async () => {
    const fixture = await createFixture();
    const input = {
      userId: fixture.userId,
      walletId: fixture.walletId,
      amountMinor: 10_000,
      idempotencyKey: "repeat-key",
    };

    const first = await moveWalletToSalary(input);
    const replay = await moveWalletToSalary(input);

    expect(first.created).toBe(true);
    expect(replay.created).toBe(false);
    expect(replay.movement.id).toBe(first.movement.id);
    expect(replay.walletBalance.postedBalanceMinor).toBe(30_000);
    expect(replay.salaryBalance.postedBalanceMinor).toBe(70_000);

    const movements = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        and(
          eq(schema.ledgerTransactions.userId, fixture.userId),
          eq(schema.ledgerTransactions.type, "wallet_to_salary"),
        ),
      );
    expect(movements).toHaveLength(1);
  });

  it("rejects reusing an idempotency key for a different amount or wallet", async () => {
    const fixture = await createFixture();

    await moveWalletToSalary({
      userId: fixture.userId,
      walletId: fixture.walletId,
      amountMinor: 10_000,
      idempotencyKey: "conflict-key",
    });

    await expect(
      moveWalletToSalary({
        userId: fixture.userId,
        walletId: fixture.walletId,
        amountMinor: 11_000,
        idempotencyKey: "conflict-key",
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_CONFLICT",
    });

    await expect(
      moveWalletToSalary({
        userId: fixture.userId,
        walletId: randomUUID(),
        amountMinor: 10_000,
        idempotencyKey: "conflict-key",
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_CONFLICT",
    });

    const walletBalance = await getAccountBalance(fixture.walletAccountId);
    expect(walletBalance.postedBalanceMinor).toBe(30_000);
    const salaryBalance = await getAccountBalance(fixture.salaryAccountId);
    expect(salaryBalance.postedBalanceMinor).toBe(70_000);
  });

  it("rejects an amount above the wallet's available balance without posting", async () => {
    const fixture = await createFixture();

    await expect(
      moveWalletToSalary({
        userId: fixture.userId,
        walletId: fixture.walletId,
        amountMinor: 40_001,
        idempotencyKey: "too-much",
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: "INSUFFICIENT_FUNDS",
      fields: { amountMinor: expect.any(String) },
    });

    const movements = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        and(
          eq(schema.ledgerTransactions.userId, fixture.userId),
          eq(schema.ledgerTransactions.type, "wallet_to_salary"),
        ),
      );
    expect(movements).toHaveLength(0);
    expect((await getAccountBalance(fixture.walletAccountId)).postedBalanceMinor).toBe(
      40_000,
    );
    expect((await getAccountBalance(fixture.salaryAccountId)).postedBalanceMinor).toBe(
      60_000,
    );
  });

  it("does not treat pending incoming wallet credits as available", async () => {
    const fixture = await createFixture({
      walletMinor: 40_000,
      pendingIncomingMinor: 20_000,
    });

    const before = await getAccountBalance(fixture.walletAccountId);
    expect(before).toMatchObject({
      postedBalanceMinor: 40_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 40_000,
    });

    await expect(
      moveWalletToSalary({
        userId: fixture.userId,
        walletId: fixture.walletId,
        amountMinor: 45_000,
        idempotencyKey: "pending-in-too-much",
      }),
    ).rejects.toMatchObject({ status: 409, code: "INSUFFICIENT_FUNDS" });

    const result = await moveWalletToSalary({
      userId: fixture.userId,
      walletId: fixture.walletId,
      amountMinor: 40_000,
      idempotencyKey: "pending-in-exact",
    });
    expect(result.walletBalance).toMatchObject({
      postedBalanceMinor: 0,
      pendingHoldMinor: 0,
      availableBalanceMinor: 0,
    });
  });

  it("holds pending outgoing wallet funds so they cannot be moved to salary", async () => {
    const fixture = await createFixture({
      walletMinor: 40_000,
      pendingOutgoingMinor: 10_000,
    });

    const before = await getAccountBalance(fixture.walletAccountId);
    expect(before).toMatchObject({
      postedBalanceMinor: 40_000,
      pendingHoldMinor: 10_000,
      availableBalanceMinor: 30_000,
    });

    await expect(
      moveWalletToSalary({
        userId: fixture.userId,
        walletId: fixture.walletId,
        amountMinor: 35_000,
        idempotencyKey: "pending-out-too-much",
      }),
    ).rejects.toMatchObject({ status: 409, code: "INSUFFICIENT_FUNDS" });

    const result = await moveWalletToSalary({
      userId: fixture.userId,
      walletId: fixture.walletId,
      amountMinor: 30_000,
      idempotencyKey: "pending-out-exact",
    });
    expect(result.walletBalance).toMatchObject({
      postedBalanceMinor: 10_000,
      pendingHoldMinor: 10_000,
      availableBalanceMinor: 0,
    });
  });

  it("requires approved KYC before moving funds", async () => {
    const fixture = await createFixture({ kycApproved: false });

    await expect(
      moveWalletToSalary({
        userId: fixture.userId,
        walletId: fixture.walletId,
        amountMinor: 10_000,
        idempotencyKey: "kyc-blocked",
      }),
    ).rejects.toBeInstanceOf(KycEligibilityError);

    const movements = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        and(
          eq(schema.ledgerTransactions.userId, fixture.userId),
          eq(schema.ledgerTransactions.type, "wallet_to_salary"),
        ),
      );
    expect(movements).toHaveLength(0);
  });

  it("returns 404 for another user's wallet, a missing wallet, or a deleted wallet", async () => {
    const owner = await createFixture();
    const other = await createFixture();
    const deleted = await createFixture({
      walletMinor: 0,
      deleted: true,
    });

    await expect(
      moveWalletToSalary({
        userId: other.userId,
        walletId: owner.walletId,
        amountMinor: 10_000,
        idempotencyKey: "not-mine",
      }),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });

    await expect(
      moveWalletToSalary({
        userId: owner.userId,
        walletId: randomUUID(),
        amountMinor: 10_000,
        idempotencyKey: "missing-wallet",
      }),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });

    await expect(
      moveWalletToSalary({
        userId: deleted.userId,
        walletId: deleted.walletId,
        amountMinor: 10_000,
        idempotencyKey: "deleted-wallet",
      }),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
  });

  it("validates amount, wallet id and idempotency key", async () => {
    const fixture = await createFixture();
    const base = {
      userId: fixture.userId,
      walletId: fixture.walletId,
      amountMinor: 10_000,
      idempotencyKey: "valid-key",
    };

    for (const amountMinor of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(
        moveWalletToSalary({ ...base, amountMinor }),
      ).rejects.toMatchObject({
        status: 400,
        code: "VALIDATION_ERROR",
        fields: { amountMinor: expect.any(String) },
      });
    }

    await expect(
      moveWalletToSalary({ ...base, walletId: "not-a-uuid" }),
    ).rejects.toMatchObject({
      status: 400,
      code: "VALIDATION_ERROR",
      fields: { walletId: expect.any(String) },
    });

    for (const idempotencyKey of [undefined, null, "", "   "]) {
      await expect(
        moveWalletToSalary({ ...base, idempotencyKey }),
      ).rejects.toMatchObject({
        status: 400,
        code: "IDEMPOTENCY_KEY_REQUIRED",
      });
    }

    for (const idempotencyKey of ["bad key", "line\nbreak", "x".repeat(201)]) {
      await expect(
        moveWalletToSalary({ ...base, idempotencyKey }),
      ).rejects.toMatchObject({
        status: 400,
        code: "VALIDATION_ERROR",
        fields: { idempotencyKey: expect.any(String) },
      });
    }
  });

  it("is unavailable when the wallet-to-salary feature flag is disabled", async () => {
    const fixture = await createFixture();

    await expect(
      moveWalletToSalary(
        {
          userId: fixture.userId,
          walletId: fixture.walletId,
          amountMinor: 10_000,
          idempotencyKey: "disabled",
        },
        { enabled: false },
      ),
    ).rejects.toMatchObject({
      status: 404,
      code: "WALLET_TO_SALARY_DISABLED",
    });
  });

  it("rejects a wallet whose currency differs from the salary account", async () => {
    const fixture = await createFixture({
      walletMinor: 0,
      walletCurrency: "USD",
    });

    await expect(
      moveWalletToSalary({
        userId: fixture.userId,
        walletId: fixture.walletId,
        amountMinor: 1_000,
        idempotencyKey: "currency-mismatch",
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: "CURRENCY_MISMATCH",
    });
  });

  it("serializes concurrent requests with different keys so funds cannot be overspent", async () => {
    const fixture = await createFixture({ walletMinor: 40_000 });
    const settled = await Promise.allSettled([
      moveWalletToSalary({
        userId: fixture.userId,
        walletId: fixture.walletId,
        amountMinor: 30_000,
        idempotencyKey: "concurrent-a",
      }),
      moveWalletToSalary({
        userId: fixture.userId,
        walletId: fixture.walletId,
        amountMinor: 30_000,
        idempotencyKey: "concurrent-b",
      }),
    ]);

    const fulfilled = settled.filter((result) => result.status === "fulfilled");
    const rejected = settled.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({
      reason: { status: 409, code: "INSUFFICIENT_FUNDS" },
    });

    const movements = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        and(
          eq(schema.ledgerTransactions.userId, fixture.userId),
          eq(schema.ledgerTransactions.type, "wallet_to_salary"),
        ),
      );
    expect(movements).toHaveLength(1);
    expect(
      (await getAccountBalance(fixture.walletAccountId)).postedBalanceMinor,
    ).toBe(10_000);
    expect(
      (await getAccountBalance(fixture.salaryAccountId)).postedBalanceMinor,
    ).toBe(90_000);
  });

  it("collapses concurrent identical requests into one movement", async () => {
    const fixture = await createFixture({ walletMinor: 40_000 });
    const input = {
      userId: fixture.userId,
      walletId: fixture.walletId,
      amountMinor: 10_000,
      idempotencyKey: "concurrent-same",
    };

    const [first, second] = await Promise.all([
      moveWalletToSalary(input),
      moveWalletToSalary(input),
    ]);

    expect([first.created, second.created].sort()).toEqual([false, true]);
    expect(first.movement.id).toBe(second.movement.id);
    const movements = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        and(
          eq(schema.ledgerTransactions.userId, fixture.userId),
          eq(schema.ledgerTransactions.type, "wallet_to_salary"),
        ),
      );
    expect(movements).toHaveLength(1);
    expect(
      (await getAccountBalance(fixture.walletAccountId)).postedBalanceMinor,
    ).toBe(30_000);
  });
});
