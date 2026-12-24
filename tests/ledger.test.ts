import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { eq, inArray, like, sql } from "drizzle-orm";
import { closeDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {
  ensureLedgerAccount,
  ensurePlatformAccounts,
  ensureUserSalaryAccount,
  ensureWalletAccount,
  getLedgerAccountByCode,
} from "@/lib/ledger/accounts";
import {
  getAccountBalance,
  getAvailableBalance,
  getPendingHold,
  getPostedBalance,
} from "@/lib/ledger/balances";
import {
  PLATFORM_LEDGER_ACCOUNTS,
  userSalaryAccountCode,
  userWalletAccountCode,
  type PlatformLedgerAccountCode,
} from "@/lib/ledger/constants";
import { postLedgerTransaction, reverseLedgerTransaction } from "@/lib/ledger/posting";
import {
  LEDGER_TRANSITION_TARGETS,
  assertLedgerTransition,
  canTransitionLedgerTransaction,
  transitionLedgerTransaction,
} from "@/lib/ledger/transitions";
import type {
  PostLedgerTransactionInput,
  PostLedgerTransactionResult,
} from "@/lib/ledger/types";
import { createTestDb } from "./helpers/db";

const { db, client } = createTestDb();
const EMAIL_PREFIX = "ledger-test-";

async function createContext(label: string) {
  const platform = await ensurePlatformAccounts();
  const [user] = await db
    .insert(schema.users)
    .values({
      id: randomUUID(),
      email: `${EMAIL_PREFIX}${label}-${randomUUID()}@example.test`,
      firstName: "Ledger",
      lastName: "Tester",
      name: "Ledger Tester",
      emailVerified: true,
    })
    .returning();
  const salary = await ensureUserSalaryAccount(user.id);
  const walletId = randomUUID();
  const wallet = await ensureWalletAccount(walletId);
  return { platform, user, salary, wallet, walletId };
}

type LedgerContext = Awaited<ReturnType<typeof createContext>>;

function postSalary(
  ctx: LedgerContext,
  amountMinor: number,
  overrides: Partial<PostLedgerTransactionInput> = {},
): Promise<PostLedgerTransactionResult> {
  return postLedgerTransaction({
    reference: `sal:${randomUUID()}`,
    type: "salary_received",
    userId: ctx.user.id,
    amountMinor,
    entries: [
      {
        accountId: ctx.platform.platform_cash.id,
        direction: "debit",
        amountMinor,
      },
      { accountId: ctx.salary.id, direction: "credit", amountMinor },
    ],
    ...overrides,
  });
}

async function expectLedgerError(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({
    name: "LedgerError",
    code,
  });
}

async function assertTransactionBalanced(transactionId: string) {
  const entries = await db
    .select({
      direction: schema.ledgerEntries.direction,
      amountMinor: schema.ledgerEntries.amountMinor,
    })
    .from(schema.ledgerEntries)
    .where(eq(schema.ledgerEntries.transactionId, transactionId));
  expect(entries.length).toBeGreaterThanOrEqual(2);
  let debits = 0;
  let credits = 0;
  for (const entry of entries) {
    if (entry.direction === "debit") debits += entry.amountMinor;
    else credits += entry.amountMinor;
  }
  expect(debits).toBe(credits);
  return entries;
}

afterAll(async () => {
  // ledger_entries are immutable by trigger in production. Tests need to
  // remove their fixtures; disable the guards only for this cleanup.
  await db.execute(
    sql`ALTER TABLE "ledger_entries" DISABLE TRIGGER "ledger_entries_no_update_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "ledger_entries" DISABLE TRIGGER "ledger_entries_balance_check"`,
  );
  try {
    await db.delete(schema.ledgerEntries);
    await db.delete(schema.ledgerTransactions);
    await db
      .delete(schema.ledgerAccounts)
      .where(inArray(schema.ledgerAccounts.ownerType, ["user", "wallet"]));
    await db
      .delete(schema.users)
      .where(like(schema.users.email, `${EMAIL_PREFIX}%`));
  } finally {
    await db.execute(
      sql`ALTER TABLE "ledger_entries" ENABLE TRIGGER "ledger_entries_no_update_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "ledger_entries" ENABLE TRIGGER "ledger_entries_balance_check"`,
    );
  }
  await closeDb();
  await client.end({ timeout: 5 });
});

describe("ledger accounts", () => {
  it("ensures platform, salary, wallet and beneficiary payout accounts idempotently", async () => {
    const first = await ensurePlatformAccounts();
    expect(Object.keys(first).sort()).toEqual(
      PLATFORM_LEDGER_ACCOUNTS.map((account) => account.code).sort(),
    );
    expect(first.platform_cash).toMatchObject({
      code: "platform_cash",
      type: "asset",
      normalBalance: "debit",
      ownerType: "platform",
      ownerId: null,
      currency: "NGN",
    });
    expect(first.beneficiary_payout).toMatchObject({
      code: "beneficiary_payout",
      type: "liability",
      normalBalance: "credit",
      ownerType: "platform",
      ownerId: null,
      currency: "NGN",
    });
    expect(first.platform_fees).toMatchObject({
      type: "income",
      normalBalance: "credit",
    });
    expect(first.fee_expense).toMatchObject({
      type: "expense",
      normalBalance: "debit",
    });
    expect(first.rounding_residual).toMatchObject({
      type: "equity",
      normalBalance: "credit",
    });

    const second = await ensurePlatformAccounts();
    for (const definition of PLATFORM_LEDGER_ACCOUNTS) {
      expect(second[definition.code].id).toBe(first[definition.code].id);
    }

    const platformCodes = PLATFORM_LEDGER_ACCOUNTS.map(
      (account) => account.code,
    ) as PlatformLedgerAccountCode[];
    const rows = await db
      .select()
      .from(schema.ledgerAccounts)
      .where(inArray(schema.ledgerAccounts.code, platformCodes));
    expect(rows).toHaveLength(PLATFORM_LEDGER_ACCOUNTS.length);

    const ctx = await createContext("accounts");
    expect(ctx.salary).toMatchObject({
      code: userSalaryAccountCode(ctx.user.id),
      type: "liability",
      normalBalance: "credit",
      ownerType: "user",
      ownerId: ctx.user.id,
      currency: "NGN",
    });
    expect(ctx.wallet).toMatchObject({
      code: userWalletAccountCode(ctx.walletId),
      type: "liability",
      normalBalance: "credit",
      ownerType: "wallet",
      ownerId: ctx.walletId,
      currency: "NGN",
    });

    expect((await ensureUserSalaryAccount(ctx.user.id)).id).toBe(
      ctx.salary.id,
    );
    expect((await ensureWalletAccount(ctx.walletId)).id).toBe(ctx.wallet.id);
    expect(
      (await getLedgerAccountByCode(userSalaryAccountCode(ctx.user.id)))?.id,
    ).toBe(ctx.salary.id);

    await expectLedgerError(
      ensureLedgerAccount({
        code: ctx.salary.code,
        name: "Conflicting account",
        type: "asset",
        normalBalance: "debit",
        ownerType: "user",
        ownerId: ctx.user.id,
      }),
      "ACCOUNT_MISMATCH",
    );
    await expectLedgerError(
      ensureLedgerAccount({
        code: "platform_cash",
        name: "Conflicting platform cash",
        type: "liability",
        normalBalance: "credit",
        ownerType: "platform",
      }),
      "ACCOUNT_MISMATCH",
    );
  });
});

describe("ledger posting", () => {
  it("posts salary credits and multi-entry fee postings with balanced entries", async () => {
    const ctx = await createContext("salary");
    const cashBefore = await getPostedBalance(ctx.platform.platform_cash.id);
    const feeBefore = await getPostedBalance(ctx.platform.fee_expense.id);

    const result = await postSalary(ctx, 500_000, {
      idempotencyKey: `sal-key:${randomUUID()}`,
      description: "December salary",
    });
    expect(result.created).toBe(true);
    expect(result.transaction).toMatchObject({
      type: "salary_received",
      status: "succeeded",
      userId: ctx.user.id,
      amountMinor: 500_000,
      currency: "NGN",
      description: "December salary",
    });
    expect(result.transaction.postedAt).toBeInstanceOf(Date);
    expect(result.transaction.completedAt).toBeInstanceOf(Date);
    expect(result.entries).toHaveLength(2);
    await assertTransactionBalanced(result.transaction.id);

    expect(await getPostedBalance(ctx.platform.platform_cash.id)).toBe(
      cashBefore + 500_000,
    );
    expect(await getPostedBalance(ctx.salary.id)).toBe(500_000);
    expect(await getAccountBalance(ctx.salary.id)).toMatchObject({
      accountId: ctx.salary.id,
      postedBalanceMinor: 500_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 500_000,
    });

    const feeAmount = 2_500;
    const netCash = 500_000 - feeAmount;
    const feePosting = await postLedgerTransaction({
      reference: `sal:fee:${randomUUID()}`,
      type: "salary_received",
      userId: ctx.user.id,
      amountMinor: 500_000,
      description: "Salary with provider fee",
      entries: [
        {
          accountId: ctx.platform.platform_cash.id,
          direction: "debit",
          amountMinor: netCash,
        },
        {
          accountId: ctx.platform.fee_expense.id,
          direction: "debit",
          amountMinor: feeAmount,
        },
        {
          accountId: ctx.salary.id,
          direction: "credit",
          amountMinor: 500_000,
        },
      ],
    });
    expect(feePosting.entries).toHaveLength(3);
    await assertTransactionBalanced(feePosting.transaction.id);

    expect(await getPostedBalance(ctx.platform.platform_cash.id)).toBe(
      cashBefore + 500_000 + netCash,
    );
    expect(await getPostedBalance(ctx.platform.fee_expense.id)).toBe(
      feeBefore + feeAmount,
    );
    expect(await getPostedBalance(ctx.salary.id)).toBe(1_000_000);
  });

  it("posts wallet allocations, wallet-to-salary moves, fees and beneficiary payouts", async () => {
    const ctx = await createContext("movements");
    const cashBefore = await getPostedBalance(ctx.platform.platform_cash.id);
    const feesBefore = await getPostedBalance(ctx.platform.platform_fees.id);
    const payoutBefore = await getPostedBalance(
      ctx.platform.beneficiary_payout.id,
    );

    await postSalary(ctx, 100_000);

    const allocation = await postLedgerTransaction({
      reference: `alloc:${randomUUID()}`,
      type: "wallet_allocation",
      userId: ctx.user.id,
      amountMinor: 30_000,
      description: "Rent wallet",
      entries: [
        { accountId: ctx.salary.id, direction: "debit", amountMinor: 30_000 },
        { accountId: ctx.wallet.id, direction: "credit", amountMinor: 30_000 },
      ],
    });
    await assertTransactionBalanced(allocation.transaction.id);
    expect(await getPostedBalance(ctx.salary.id)).toBe(70_000);
    expect(await getPostedBalance(ctx.wallet.id)).toBe(30_000);

    const walletToSalary = await postLedgerTransaction({
      reference: `w2s:${randomUUID()}`,
      type: "wallet_to_salary",
      userId: ctx.user.id,
      amountMinor: 10_000,
      entries: [
        { accountId: ctx.wallet.id, direction: "debit", amountMinor: 10_000 },
        { accountId: ctx.salary.id, direction: "credit", amountMinor: 10_000 },
      ],
    });
    await assertTransactionBalanced(walletToSalary.transaction.id);
    expect(await getPostedBalance(ctx.salary.id)).toBe(80_000);
    expect(await getPostedBalance(ctx.wallet.id)).toBe(20_000);

    const feePosting = await postLedgerTransaction({
      reference: `fee:${randomUUID()}`,
      type: "fee",
      userId: ctx.user.id,
      amountMinor: 2_000,
      entries: [
        { accountId: ctx.salary.id, direction: "debit", amountMinor: 2_000 },
        {
          accountId: ctx.platform.platform_fees.id,
          direction: "credit",
          amountMinor: 2_000,
        },
      ],
    });
    await assertTransactionBalanced(feePosting.transaction.id);
    expect(await getPostedBalance(ctx.salary.id)).toBe(78_000);
    expect(await getPostedBalance(ctx.platform.platform_fees.id)).toBe(
      feesBefore + 2_000,
    );

    const transfer = await postLedgerTransaction({
      reference: `trf:${randomUUID()}`,
      type: "beneficiary_transfer",
      status: "processing",
      userId: ctx.user.id,
      amountMinor: 50_000,
      entries: [
        { accountId: ctx.salary.id, direction: "debit", amountMinor: 50_000 },
        {
          accountId: ctx.platform.beneficiary_payout.id,
          direction: "credit",
          amountMinor: 50_000,
        },
      ],
    });
    await assertTransactionBalanced(transfer.transaction.id);

    // Pending/processing entries are holds, not posted balances.
    expect(await getPostedBalance(ctx.salary.id)).toBe(78_000);
    expect(await getPendingHold(ctx.salary.id)).toBe(50_000);
    expect(await getAvailableBalance(ctx.salary.id)).toBe(28_000);
    expect(await getPostedBalance(ctx.platform.beneficiary_payout.id)).toBe(
      payoutBefore,
    );
    expect(await getAccountBalance(ctx.platform.beneficiary_payout.id)).toMatchObject(
      {
        postedBalanceMinor: payoutBefore,
        pendingHoldMinor: 0,
        availableBalanceMinor: payoutBefore,
      },
    );

    // Status transitions change derived balances without touching accounts.
    const settled = await transitionLedgerTransaction({
      transactionId: transfer.transaction.id,
      to: "succeeded",
    });
    expect(settled.changed).toBe(true);
    expect(settled.transaction.postedAt).toBeInstanceOf(Date);
    expect(settled.transaction.completedAt).toBeInstanceOf(Date);

    expect(await getPostedBalance(ctx.salary.id)).toBe(28_000);
    expect(await getPendingHold(ctx.salary.id)).toBe(0);
    expect(await getAvailableBalance(ctx.salary.id)).toBe(28_000);
    expect(await getPostedBalance(ctx.platform.beneficiary_payout.id)).toBe(
      payoutBefore + 50_000,
    );
    expect(await getPostedBalance(ctx.platform.platform_cash.id)).toBe(
      cashBefore + 100_000,
    );
  });

  it("derives posted, hold and available balances from ledger entries, not cached columns", async () => {
    const columns = await db.execute<{ column_name: string }>(sql`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'ledger_accounts'
    `);
    expect(
      columns
        .map((column) => column.column_name)
        .filter(
          (name) => /balance/i.test(name) && name !== "normal_balance",
        ),
    ).toEqual([]);

    const ctx = await createContext("derived-balances");
    const cashBefore = await getPostedBalance(ctx.platform.platform_cash.id);

    await postSalary(ctx, 120_000);
    const hold = await postLedgerTransaction({
      reference: `trf:${randomUUID()}`,
      type: "beneficiary_transfer",
      status: "processing",
      userId: ctx.user.id,
      amountMinor: 40_000,
      entries: [
        { accountId: ctx.salary.id, direction: "debit", amountMinor: 40_000 },
        {
          accountId: ctx.platform.beneficiary_payout.id,
          direction: "credit",
          amountMinor: 40_000,
        },
      ],
    });
    const pendingIncoming = await postLedgerTransaction({
      reference: `sal:pending:${randomUUID()}`,
      type: "salary_received",
      status: "pending",
      userId: ctx.user.id,
      amountMinor: 25_000,
      entries: [
        {
          accountId: ctx.platform.platform_cash.id,
          direction: "debit",
          amountMinor: 25_000,
        },
        { accountId: ctx.salary.id, direction: "credit", amountMinor: 25_000 },
      ],
    });

    const entryRows = await db
      .select({
        direction: schema.ledgerEntries.direction,
        amountMinor: schema.ledgerEntries.amountMinor,
        status: schema.ledgerTransactions.status,
      })
      .from(schema.ledgerEntries)
      .innerJoin(
        schema.ledgerTransactions,
        eq(schema.ledgerEntries.transactionId, schema.ledgerTransactions.id),
      )
      .where(eq(schema.ledgerEntries.accountId, ctx.salary.id));
    let expectedPosted = 0;
    let expectedHold = 0;
    for (const entry of entryRows) {
      if (entry.status === "succeeded" || entry.status === "reversed") {
        expectedPosted +=
          entry.direction === "credit"
            ? entry.amountMinor
            : -entry.amountMinor;
      } else if (
        (entry.status === "pending" || entry.status === "processing") &&
        entry.direction === "debit"
      ) {
        expectedHold += entry.amountMinor;
      }
    }
    expect(expectedPosted).toBe(120_000);
    expect(expectedHold).toBe(40_000);
    expect(await getPostedBalance(ctx.salary.id)).toBe(expectedPosted);
    expect(await getPendingHold(ctx.salary.id)).toBe(expectedHold);
    expect(await getAvailableBalance(ctx.salary.id)).toBe(
      expectedPosted - expectedHold,
    );
    expect(await getAccountBalance(ctx.salary.id)).toMatchObject({
      postedBalanceMinor: expectedPosted,
      pendingHoldMinor: expectedHold,
      availableBalanceMinor: expectedPosted - expectedHold,
    });

    // Settling a hold changes derived balances without mutating the account.
    const accountBefore = await db
      .select()
      .from(schema.ledgerAccounts)
      .where(eq(schema.ledgerAccounts.id, ctx.salary.id));
    await transitionLedgerTransaction({
      transactionId: hold.transaction.id,
      to: "succeeded",
    });
    const accountAfter = await db
      .select()
      .from(schema.ledgerAccounts)
      .where(eq(schema.ledgerAccounts.id, ctx.salary.id));
    expect(accountAfter).toEqual(accountBefore);
    expect(await getPostedBalance(ctx.salary.id)).toBe(80_000);
    expect(await getPendingHold(ctx.salary.id)).toBe(0);
    expect(await getAvailableBalance(ctx.salary.id)).toBe(80_000);
    expect(await getPostedBalance(ctx.platform.platform_cash.id)).toBe(
      cashBefore + 120_000,
    );

    // Failing a pending incoming credit keeps it out of balances.
    await transitionLedgerTransaction({
      transactionId: pendingIncoming.transaction.id,
      to: "failed",
      reason: "validation_failed",
    });
    expect(await getPostedBalance(ctx.salary.id)).toBe(80_000);
    expect(await getAvailableBalance(ctx.salary.id)).toBe(80_000);
    expect(await getPostedBalance(ctx.platform.platform_cash.id)).toBe(
      cashBefore + 120_000,
    );
  });

  it("keeps pending salary credits and failed transactions out of available balances", async () => {
    const ctx = await createContext("pending-salary");
    const cashBefore = await getPostedBalance(ctx.platform.platform_cash.id);

    const pending = await postLedgerTransaction({
      reference: `sal:pending:${randomUUID()}`,
      type: "salary_received",
      status: "pending",
      userId: ctx.user.id,
      amountMinor: 50_000,
      entries: [
        {
          accountId: ctx.platform.platform_cash.id,
          direction: "debit",
          amountMinor: 50_000,
        },
        { accountId: ctx.salary.id, direction: "credit", amountMinor: 50_000 },
      ],
    });
    expect(pending.transaction.postedAt).toBeNull();
    expect(pending.transaction.completedAt).toBeNull();
    expect(await getPostedBalance(ctx.salary.id)).toBe(0);
    expect(await getPendingHold(ctx.salary.id)).toBe(0);
    expect(await getAvailableBalance(ctx.salary.id)).toBe(0);
    expect(await getPostedBalance(ctx.platform.platform_cash.id)).toBe(
      cashBefore,
    );

    await transitionLedgerTransaction({
      transactionId: pending.transaction.id,
      to: "failed",
      reason: "validation_failed",
    });

    expect(await getPostedBalance(ctx.salary.id)).toBe(0);
    expect(await getPendingHold(ctx.salary.id)).toBe(0);
    expect(await getAvailableBalance(ctx.salary.id)).toBe(0);
    expect(await getPostedBalance(ctx.platform.platform_cash.id)).toBe(
      cashBefore,
    );
  });

  it("validates postings before writing and rejects invalid inputs", async () => {
    const ctx = await createContext("validation");
    const badReferences: string[] = [];
    function badRef() {
      const reference = `bad:${randomUUID()}`;
      badReferences.push(reference);
      return reference;
    }
    const base = {
      type: "salary_received" as const,
      userId: ctx.user.id,
      amountMinor: 1_000,
    };
    const balancedEntries = [
      {
        accountId: ctx.platform.platform_cash.id,
        direction: "debit" as const,
        amountMinor: 1_000,
      },
      {
        accountId: ctx.salary.id,
        direction: "credit" as const,
        amountMinor: 1_000,
      },
    ];

    await expectLedgerError(
      postLedgerTransaction({
        ...base,
        reference: badRef(),
        entries: [
          {
            accountId: ctx.platform.platform_cash.id,
            direction: "debit",
            amountMinor: 1_000,
          },
          {
            accountId: ctx.salary.id,
            direction: "credit",
            amountMinor: 999,
          },
        ],
      }),
      "UNBALANCED_TRANSACTION",
    );
    await expectLedgerError(
      postLedgerTransaction({ ...base, reference: badRef(), entries: [] }),
      "MIN_ENTRIES",
    );
    await expectLedgerError(
      postLedgerTransaction({
        ...base,
        reference: badRef(),
        entries: [balancedEntries[0]],
      }),
      "MIN_ENTRIES",
    );
    await expectLedgerError(
      postLedgerTransaction({
        ...base,
        reference: badRef(),
        amountMinor: 0,
        entries: balancedEntries,
      }),
      "INVALID_AMOUNT",
    );
    await expectLedgerError(
      postLedgerTransaction({
        ...base,
        reference: badRef(),
        amountMinor: 10.5,
        entries: balancedEntries,
      }),
      "INVALID_AMOUNT",
    );
    await expectLedgerError(
      postLedgerTransaction({
        ...base,
        reference: badRef(),
        entries: [
          {
            accountId: ctx.platform.platform_cash.id,
            direction: "debit",
            amountMinor: 0,
          },
          {
            accountId: ctx.salary.id,
            direction: "credit",
            amountMinor: 0,
          },
        ],
      }),
      "INVALID_AMOUNT",
    );
    await expectLedgerError(
      postLedgerTransaction({
        ...base,
        reference: badRef(),
        entries: [
          {
            accountId: randomUUID(),
            direction: "debit",
            amountMinor: 1_000,
          },
          {
            accountId: ctx.salary.id,
            direction: "credit",
            amountMinor: 1_000,
          },
        ],
      }),
      "ACCOUNT_NOT_FOUND",
    );
    await expectLedgerError(
      postLedgerTransaction({
        ...base,
        userId: randomUUID(),
        reference: badRef(),
        entries: balancedEntries,
      }),
      "USER_NOT_FOUND",
    );
    await expectLedgerError(
      postLedgerTransaction({
        ...base,
        reference: "   ",
        entries: balancedEntries,
      }),
      "INVALID_REFERENCE",
    );
    await expectLedgerError(
      postLedgerTransaction({
        ...base,
        reference: badRef(),
        status: "failed" as never,
        entries: balancedEntries,
      }),
      "INVALID_STATUS",
    );
    await expectLedgerError(
      postLedgerTransaction({
        ...base,
        type: "reversal" as never,
        reference: badRef(),
        entries: balancedEntries,
      }),
      "INVALID_TRANSACTION_TYPE",
    );
    await expectLedgerError(
      postLedgerTransaction({
        ...base,
        reference: badRef(),
        metadata: [] as never,
        entries: balancedEntries,
      }),
      "INVALID_METADATA",
    );

    const usdAccount = await ensureLedgerAccount({
      code: `user_usd:${randomUUID()}`,
      name: "USD test account",
      type: "asset",
      normalBalance: "debit",
      ownerType: "user",
      ownerId: ctx.user.id,
      currency: "USD",
    });
    await expectLedgerError(
      postLedgerTransaction({
        ...base,
        reference: badRef(),
        entries: [
          {
            accountId: usdAccount.id,
            direction: "debit",
            amountMinor: 1_000,
          },
          {
            accountId: ctx.salary.id,
            direction: "credit",
            amountMinor: 1_000,
          },
        ],
      }),
      "CURRENCY_MISMATCH",
    );

    const rows = await db
      .select({ id: schema.ledgerTransactions.id })
      .from(schema.ledgerTransactions)
      .where(inArray(schema.ledgerTransactions.reference, badReferences));
    expect(rows).toHaveLength(0);
    await expectLedgerError(getPostedBalance(randomUUID()), "ACCOUNT_NOT_FOUND");
  });

  it("is idempotent by reference and rejects mismatched payloads", async () => {
    const ctx = await createContext("idempotency");
    const cashBefore = await getPostedBalance(ctx.platform.platform_cash.id);
    const reference = `sal:${randomUUID()}`;
    const idempotencyKey = `sal-key:${randomUUID()}`;
    const input: PostLedgerTransactionInput = {
      reference,
      idempotencyKey,
      type: "salary_received",
      userId: ctx.user.id,
      amountMinor: 120_000,
      description: "Salary",
      metadata: { source: "test", nested: { b: 2, a: 1 } },
      entries: [
        {
          accountId: ctx.platform.platform_cash.id,
          direction: "debit",
          amountMinor: 120_000,
        },
        {
          accountId: ctx.salary.id,
          direction: "credit",
          amountMinor: 120_000,
        },
      ],
    };

    const first = await postLedgerTransaction(input);
    expect(first.created).toBe(true);

    const replay = await postLedgerTransaction({
      ...input,
      metadata: { source: "test", nested: { a: 1, b: 2 } },
    });
    expect(replay.created).toBe(false);
    expect(replay.transaction.id).toBe(first.transaction.id);
    expect(replay.transaction.postedAt?.getTime()).toBe(
      first.transaction.postedAt?.getTime(),
    );
    expect(replay.entries).toHaveLength(2);
    expect(await getPostedBalance(ctx.salary.id)).toBe(120_000);
    expect(await getPostedBalance(ctx.platform.platform_cash.id)).toBe(
      cashBefore + 120_000,
    );

    await expectLedgerError(
      postLedgerTransaction({
        ...input,
        amountMinor: 130_000,
        entries: [
          {
            accountId: ctx.platform.platform_cash.id,
            direction: "debit",
            amountMinor: 130_000,
          },
          {
            accountId: ctx.salary.id,
            direction: "credit",
            amountMinor: 130_000,
          },
        ],
      }),
      "IDEMPOTENCY_CONFLICT",
    );
    await expectLedgerError(
      postLedgerTransaction({
        ...input,
        entries: [
          {
            accountId: ctx.platform.fee_expense.id,
            direction: "debit",
            amountMinor: 120_000,
          },
          {
            accountId: ctx.salary.id,
            direction: "credit",
            amountMinor: 120_000,
          },
        ],
      }),
      "IDEMPOTENCY_CONFLICT",
    );
    await expectLedgerError(
      postLedgerTransaction({
        ...input,
        reference: `sal:other:${randomUUID()}`,
      }),
      "IDEMPOTENCY_CONFLICT",
    );

    const rows = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.reference, reference));
    expect(rows).toHaveLength(1);
    const entries = await db
      .select()
      .from(schema.ledgerEntries)
      .where(eq(schema.ledgerEntries.transactionId, first.transaction.id));
    expect(entries).toHaveLength(2);
    expect(await getPostedBalance(ctx.salary.id)).toBe(120_000);
    expect(await getPostedBalance(ctx.platform.platform_cash.id)).toBe(
      cashBefore + 120_000,
    );
  });

  it("collapses concurrent retries with the same reference into one transaction", async () => {
    const ctx = await createContext("concurrency");
    const cashBefore = await getPostedBalance(ctx.platform.platform_cash.id);
    const reference = `sal:concurrent:${randomUUID()}`;
    const input: PostLedgerTransactionInput = {
      reference,
      type: "salary_received",
      userId: ctx.user.id,
      amountMinor: 90_000,
      entries: [
        {
          accountId: ctx.platform.platform_cash.id,
          direction: "debit",
          amountMinor: 90_000,
        },
        { accountId: ctx.salary.id, direction: "credit", amountMinor: 90_000 },
      ],
    };

    const results = await Promise.all(
      Array.from({ length: 6 }, () => postLedgerTransaction(input)),
    );
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(results.filter((result) => !result.created)).toHaveLength(5);
    expect(new Set(results.map((result) => result.transaction.id)).size).toBe(
      1,
    );

    const rows = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.reference, reference));
    expect(rows).toHaveLength(1);
    const entries = await db
      .select()
      .from(schema.ledgerEntries)
      .where(eq(schema.ledgerEntries.transactionId, rows[0].id));
    expect(entries).toHaveLength(2);
    expect(await getPostedBalance(ctx.salary.id)).toBe(90_000);
    expect(await getPostedBalance(ctx.platform.platform_cash.id)).toBe(
      cashBefore + 90_000,
    );
  });
});

describe("ledger reversals", () => {
  it("reverses a posted transaction with new opposite entries and restores balances", async () => {
    const ctx = await createContext("reversal");
    const cashBefore = await getPostedBalance(ctx.platform.platform_cash.id);

    await postSalary(ctx, 200_000);
    const allocationReference = `alloc:${randomUUID()}`;
    const allocation = await postLedgerTransaction({
      reference: allocationReference,
      type: "wallet_allocation",
      userId: ctx.user.id,
      amountMinor: 50_000,
      description: "Wallet allocation",
      entries: [
        { accountId: ctx.salary.id, direction: "debit", amountMinor: 50_000 },
        { accountId: ctx.wallet.id, direction: "credit", amountMinor: 50_000 },
      ],
    });
    expect(await getPostedBalance(ctx.salary.id)).toBe(150_000);
    expect(await getPostedBalance(ctx.wallet.id)).toBe(50_000);

    const originalEntriesBefore = await db
      .select()
      .from(schema.ledgerEntries)
      .where(eq(schema.ledgerEntries.transactionId, allocation.transaction.id));

    const reversal = await reverseLedgerTransaction({
      transactionId: allocation.transaction.id,
      description: "Reverse wallet allocation",
      metadata: { reason: "test" },
    });
    expect(reversal.created).toBe(true);
    expect(reversal.original).toMatchObject({
      id: allocation.transaction.id,
      status: "reversed",
    });
    expect(reversal.original.reversedAt).toBeInstanceOf(Date);
    expect(reversal.reversal).toMatchObject({
      type: "reversal",
      status: "succeeded",
      userId: ctx.user.id,
      amountMinor: 50_000,
      currency: "NGN",
      reference: `rev:${allocationReference}`,
      reversesTransactionId: allocation.transaction.id,
      description: "Reverse wallet allocation",
    });
    expect(reversal.reversal.metadata).toEqual({
      reason: "test",
      originalReference: allocationReference,
    });
    expect(reversal.reversal.postedAt).toBeInstanceOf(Date);
    expect(reversal.reversal.completedAt).toBeInstanceOf(Date);
    expect(reversal.entries).toHaveLength(2);
    expect(
      reversal.entries
        .map(
          (entry) =>
            `${entry.accountId}:${entry.direction}:${entry.amountMinor}`,
        )
        .sort(),
    ).toEqual(
      [
        `${ctx.salary.id}:credit:50000`,
        `${ctx.wallet.id}:debit:50000`,
      ].sort(),
    );
    await assertTransactionBalanced(reversal.reversal.id);

    const originalEntriesAfter = await db
      .select()
      .from(schema.ledgerEntries)
      .where(eq(schema.ledgerEntries.transactionId, allocation.transaction.id));
    expect(originalEntriesAfter.map((entry) => entry.id).sort()).toEqual(
      originalEntriesBefore.map((entry) => entry.id).sort(),
    );
    expect(
      originalEntriesAfter
        .map(
          (entry) =>
            `${entry.accountId}:${entry.direction}:${entry.amountMinor}`,
        )
        .sort(),
    ).toEqual(
      originalEntriesBefore
        .map(
          (entry) =>
            `${entry.accountId}:${entry.direction}:${entry.amountMinor}`,
        )
        .sort(),
    );

    expect(await getPostedBalance(ctx.salary.id)).toBe(200_000);
    expect(await getPostedBalance(ctx.wallet.id)).toBe(0);
    expect(await getAvailableBalance(ctx.salary.id)).toBe(200_000);
    expect(await getPostedBalance(ctx.platform.platform_cash.id)).toBe(
      cashBefore + 200_000,
    );

    const replayById = await reverseLedgerTransaction({
      transactionId: allocation.transaction.id,
    });
    expect(replayById.created).toBe(false);
    expect(replayById.reversal.id).toBe(reversal.reversal.id);
    expect(replayById.entries).toHaveLength(2);

    const replayByReference = await reverseLedgerTransaction({
      originalReference: allocationReference,
    });
    expect(replayByReference.created).toBe(false);
    expect(replayByReference.reversal.id).toBe(reversal.reversal.id);

    await expectLedgerError(
      reverseLedgerTransaction({
        transactionId: allocation.transaction.id,
        reference: `rev:custom:${randomUUID()}`,
      }),
      "ALREADY_REVERSED",
    );
    await expectLedgerError(
      reverseLedgerTransaction({ transactionId: reversal.reversal.id }),
      "TRANSACTION_NOT_REVERSIBLE",
    );

    expect(await getPostedBalance(ctx.salary.id)).toBe(200_000);
    expect(await getPostedBalance(ctx.wallet.id)).toBe(0);
    const reversalRows = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        eq(
          schema.ledgerTransactions.reversesTransactionId,
          allocation.transaction.id,
        ),
      );
    expect(reversalRows).toHaveLength(1);
  });

  it("reverses multi-entry fee postings across all accounts", async () => {
    const ctx = await createContext("fee-reversal");
    const cashBefore = await getPostedBalance(ctx.platform.platform_cash.id);
    const feeBefore = await getPostedBalance(ctx.platform.fee_expense.id);
    const salaryBefore = await getPostedBalance(ctx.salary.id);

    const posting = await postLedgerTransaction({
      reference: `sal:fee:${randomUUID()}`,
      type: "salary_received",
      userId: ctx.user.id,
      amountMinor: 100_000,
      entries: [
        {
          accountId: ctx.platform.platform_cash.id,
          direction: "debit",
          amountMinor: 97_000,
        },
        {
          accountId: ctx.platform.fee_expense.id,
          direction: "debit",
          amountMinor: 3_000,
        },
        {
          accountId: ctx.salary.id,
          direction: "credit",
          amountMinor: 100_000,
        },
      ],
    });
    expect(await getPostedBalance(ctx.platform.platform_cash.id)).toBe(
      cashBefore + 97_000,
    );
    expect(await getPostedBalance(ctx.platform.fee_expense.id)).toBe(
      feeBefore + 3_000,
    );
    expect(await getPostedBalance(ctx.salary.id)).toBe(salaryBefore + 100_000);

    const reversal = await reverseLedgerTransaction({
      transactionId: posting.transaction.id,
    });
    expect(reversal.entries).toHaveLength(3);
    expect(
      reversal.entries
        .map(
          (entry) =>
            `${entry.accountId}:${entry.direction}:${entry.amountMinor}`,
        )
        .sort(),
    ).toEqual(
      [
        `${ctx.platform.platform_cash.id}:credit:97000`,
        `${ctx.platform.fee_expense.id}:credit:3000`,
        `${ctx.salary.id}:debit:100000`,
      ].sort(),
    );
    await assertTransactionBalanced(reversal.reversal.id);

    expect(await getPostedBalance(ctx.platform.platform_cash.id)).toBe(
      cashBefore,
    );
    expect(await getPostedBalance(ctx.platform.fee_expense.id)).toBe(feeBefore);
    expect(await getPostedBalance(ctx.salary.id)).toBe(salaryBefore);
  });

  it("rejects reversals of pending, failed and missing transactions", async () => {
    const ctx = await createContext("non-reversible");
    const pending = await postLedgerTransaction({
      reference: `sal:pending:${randomUUID()}`,
      type: "salary_received",
      status: "pending",
      userId: ctx.user.id,
      amountMinor: 25_000,
      entries: [
        {
          accountId: ctx.platform.platform_cash.id,
          direction: "debit",
          amountMinor: 25_000,
        },
        { accountId: ctx.salary.id, direction: "credit", amountMinor: 25_000 },
      ],
    });

    await expectLedgerError(
      reverseLedgerTransaction({ transactionId: pending.transaction.id }),
      "TRANSACTION_NOT_REVERSIBLE",
    );

    await transitionLedgerTransaction({
      transactionId: pending.transaction.id,
      to: "failed",
    });

    await expectLedgerError(
      reverseLedgerTransaction({ transactionId: pending.transaction.id }),
      "TRANSACTION_NOT_REVERSIBLE",
    );
    await expectLedgerError(
      reverseLedgerTransaction({ transactionId: randomUUID() }),
      "TRANSACTION_NOT_FOUND",
    );
    await expectLedgerError(
      reverseLedgerTransaction({
        originalReference: `missing:${randomUUID()}`,
      }),
      "TRANSACTION_NOT_FOUND",
    );
    await expectLedgerError(reverseLedgerTransaction({}), "INVALID_INPUT");

    const reversalRows = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        eq(
          schema.ledgerTransactions.reversesTransactionId,
          pending.transaction.id,
        ),
      );
    expect(reversalRows).toHaveLength(0);
  });

  it("keeps every ledger transaction balanced with at least two entries", async () => {
    const unbalanced = await db.execute<{
      id: string;
      entry_count: string;
      debit_total: string;
      credit_total: string;
    }>(sql`
      select
        lt.id,
        count(le.id)::text as entry_count,
        coalesce(sum(case when le.direction = 'debit' then le.amount_minor else 0 end), 0)::text as debit_total,
        coalesce(sum(case when le.direction = 'credit' then le.amount_minor else 0 end), 0)::text as credit_total
      from ledger_transactions lt
      left join ledger_entries le on le.transaction_id = lt.id
      group by lt.id
      having count(le.id) < 2
        or coalesce(sum(case when le.direction = 'debit' then le.amount_minor else 0 end), 0)
          <> coalesce(sum(case when le.direction = 'credit' then le.amount_minor else 0 end), 0)
    `);
    expect(unbalanced).toHaveLength(0);
  });
});

describe("ledger transaction statuses", () => {
  it("records every economic event type once per reference", async () => {
    const ctx = await createContext("types");
    const userId = ctx.user.id;
    const key = () => `key:${randomUUID()}`;

    const salary = await postLedgerTransaction({
      reference: `sal:${randomUUID()}`,
      idempotencyKey: key(),
      type: "salary_received",
      userId,
      amountMinor: 300_000,
      entries: [
        {
          accountId: ctx.platform.platform_cash.id,
          direction: "debit",
          amountMinor: 300_000,
        },
        { accountId: ctx.salary.id, direction: "credit", amountMinor: 300_000 },
      ],
    });
    const allocation = await postLedgerTransaction({
      reference: `alloc:${randomUUID()}`,
      idempotencyKey: key(),
      type: "wallet_allocation",
      userId,
      amountMinor: 100_000,
      entries: [
        { accountId: ctx.salary.id, direction: "debit", amountMinor: 100_000 },
        { accountId: ctx.wallet.id, direction: "credit", amountMinor: 100_000 },
      ],
    });
    const transfer = await postLedgerTransaction({
      reference: `trf:${randomUUID()}`,
      idempotencyKey: key(),
      type: "beneficiary_transfer",
      status: "processing",
      userId,
      amountMinor: 50_000,
      entries: [
        { accountId: ctx.salary.id, direction: "debit", amountMinor: 50_000 },
        {
          accountId: ctx.platform.beneficiary_payout.id,
          direction: "credit",
          amountMinor: 50_000,
        },
      ],
    });
    const moveBack = await postLedgerTransaction({
      reference: `w2s:${randomUUID()}`,
      idempotencyKey: key(),
      type: "wallet_to_salary",
      userId,
      amountMinor: 20_000,
      entries: [
        { accountId: ctx.wallet.id, direction: "debit", amountMinor: 20_000 },
        { accountId: ctx.salary.id, direction: "credit", amountMinor: 20_000 },
      ],
    });
    const fee = await postLedgerTransaction({
      reference: `fee:${randomUUID()}`,
      idempotencyKey: key(),
      type: "fee",
      userId,
      amountMinor: 1_500,
      entries: [
        { accountId: ctx.salary.id, direction: "debit", amountMinor: 1_500 },
        {
          accountId: ctx.platform.platform_fees.id,
          direction: "credit",
          amountMinor: 1_500,
        },
      ],
    });
    const refund = await postLedgerTransaction({
      reference: `refund:${randomUUID()}`,
      idempotencyKey: key(),
      type: "refund",
      userId,
      amountMinor: 5_000,
      metadata: { refundsReference: allocation.transaction.reference },
      entries: [
        {
          accountId: ctx.platform.platform_cash.id,
          direction: "debit",
          amountMinor: 5_000,
        },
        { accountId: ctx.salary.id, direction: "credit", amountMinor: 5_000 },
      ],
    });

    const posted = [salary, allocation, transfer, moveBack, fee, refund];
    expect(posted.map((result) => result.transaction.type).sort()).toEqual([
      "beneficiary_transfer",
      "fee",
      "refund",
      "salary_received",
      "wallet_allocation",
      "wallet_to_salary",
    ]);
    expect(posted.every((result) => result.created)).toBe(true);
    expect(new Set(posted.map((r) => r.transaction.reference)).size).toBe(6);
    expect(new Set(posted.map((r) => r.transaction.idempotencyKey)).size).toBe(
      6,
    );
    for (const result of posted) {
      await assertTransactionBalanced(result.transaction.id);
    }
    expect(refund.transaction.metadata).toEqual({
      refundsReference: allocation.transaction.reference,
    });

    // One row per event: a retried posting replays instead of duplicating.
    const replay = await postLedgerTransaction({
      reference: transfer.transaction.reference,
      idempotencyKey: transfer.transaction.idempotencyKey,
      type: "beneficiary_transfer",
      status: "processing",
      userId,
      amountMinor: 50_000,
      entries: [
        { accountId: ctx.salary.id, direction: "debit", amountMinor: 50_000 },
        {
          accountId: ctx.platform.beneficiary_payout.id,
          direction: "credit",
          amountMinor: 50_000,
        },
      ],
    });
    expect(replay.created).toBe(false);
    expect(replay.transaction.id).toBe(transfer.transaction.id);

    const rows = await db
      .select({ type: schema.ledgerTransactions.type })
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.userId, userId));
    expect(rows).toHaveLength(6);
  });

  it("moves a pending credit through processing to succeeded with timestamps", async () => {
    const ctx = await createContext("status-flow");
    const pending = await postLedgerTransaction({
      reference: `sal:pending:${randomUUID()}`,
      type: "salary_received",
      status: "pending",
      userId: ctx.user.id,
      amountMinor: 40_000,
      entries: [
        {
          accountId: ctx.platform.platform_cash.id,
          direction: "debit",
          amountMinor: 40_000,
        },
        { accountId: ctx.salary.id, direction: "credit", amountMinor: 40_000 },
      ],
    });
    expect(await getPostedBalance(ctx.salary.id)).toBe(0);
    expect(await getAvailableBalance(ctx.salary.id)).toBe(0);

    const processing = await transitionLedgerTransaction({
      transactionId: pending.transaction.id,
      to: "processing",
    });
    expect(processing).toMatchObject({
      changed: true,
      previousStatus: "pending",
    });
    expect(processing.transaction.status).toBe("processing");
    expect(processing.transaction.postedAt).toBeNull();
    expect(processing.transaction.completedAt).toBeNull();
    expect(await getPostedBalance(ctx.salary.id)).toBe(0);

    const succeeded = await transitionLedgerTransaction({
      reference: pending.transaction.reference,
      to: "succeeded",
    });
    expect(succeeded).toMatchObject({
      changed: true,
      previousStatus: "processing",
    });
    expect(succeeded.transaction.status).toBe("succeeded");
    expect(succeeded.transaction.postedAt).toBeInstanceOf(Date);
    expect(succeeded.transaction.completedAt).toBeInstanceOf(Date);
    expect(succeeded.transaction.statusReason).toBeNull();
    expect(await getPostedBalance(ctx.salary.id)).toBe(40_000);
    expect(await getPendingHold(ctx.salary.id)).toBe(0);
    expect(await getAvailableBalance(ctx.salary.id)).toBe(40_000);

    // Replaying the same transition is a no-op and keeps the timestamps.
    const replay = await transitionLedgerTransaction({
      transactionId: pending.transaction.id,
      to: "succeeded",
    });
    expect(replay.changed).toBe(false);
    expect(replay.transaction.completedAt?.getTime()).toBe(
      succeeded.transaction.completedAt?.getTime(),
    );

    // pending -> succeeded directly is allowed for instant settlements.
    const instant = await postLedgerTransaction({
      reference: `sal:instant:${randomUUID()}`,
      type: "salary_received",
      status: "pending",
      userId: ctx.user.id,
      amountMinor: 10_000,
      entries: [
        {
          accountId: ctx.platform.platform_cash.id,
          direction: "debit",
          amountMinor: 10_000,
        },
        { accountId: ctx.salary.id, direction: "credit", amountMinor: 10_000 },
      ],
    });
    const direct = await transitionLedgerTransaction({
      transactionId: instant.transaction.id,
      to: "succeeded",
    });
    expect(direct.previousStatus).toBe("pending");
    expect(await getPostedBalance(ctx.salary.id)).toBe(50_000);
  });

  it("fails a pending hold, releases the funds and keeps failed terminal", async () => {
    const ctx = await createContext("fail-flow");
    const payoutBefore = await getPostedBalance(
      ctx.platform.beneficiary_payout.id,
    );
    await postSalary(ctx, 100_000);
    const hold = await postLedgerTransaction({
      reference: `trf:${randomUUID()}`,
      type: "beneficiary_transfer",
      status: "pending",
      userId: ctx.user.id,
      amountMinor: 60_000,
      entries: [
        { accountId: ctx.salary.id, direction: "debit", amountMinor: 60_000 },
        {
          accountId: ctx.platform.beneficiary_payout.id,
          direction: "credit",
          amountMinor: 60_000,
        },
      ],
    });
    expect(await getAvailableBalance(ctx.salary.id)).toBe(40_000);
    expect(await getPendingHold(ctx.salary.id)).toBe(60_000);

    const failed = await transitionLedgerTransaction({
      transactionId: hold.transaction.id,
      to: "failed",
      reason: "provider_rejected",
    });
    expect(failed.transaction.status).toBe("failed");
    expect(failed.transaction.statusReason).toBe("provider_rejected");
    expect(failed.transaction.postedAt).toBeNull();
    expect(failed.transaction.completedAt).toBeInstanceOf(Date);
    expect(await getPendingHold(ctx.salary.id)).toBe(0);
    expect(await getAvailableBalance(ctx.salary.id)).toBe(100_000);
    expect(await getPostedBalance(ctx.platform.beneficiary_payout.id)).toBe(
      payoutBefore,
    );

    await expectLedgerError(
      transitionLedgerTransaction({
        transactionId: hold.transaction.id,
        to: "succeeded",
      }),
      "INVALID_TRANSITION",
    );
    await expectLedgerError(
      transitionLedgerTransaction({
        transactionId: hold.transaction.id,
        to: "processing",
      }),
      "INVALID_TRANSITION",
    );
    await expectLedgerError(
      reverseLedgerTransaction({ transactionId: hold.transaction.id }),
      "TRANSACTION_NOT_REVERSIBLE",
    );

    const retry = await transitionLedgerTransaction({
      transactionId: hold.transaction.id,
      to: "failed",
    });
    expect(retry.changed).toBe(false);
    // The stored reason survives a repeat failure notification.
    expect(retry.transaction.statusReason).toBe("provider_rejected");

    const [row] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.id, hold.transaction.id));
    expect(row.status).toBe("failed");
    expect(await getAvailableBalance(ctx.salary.id)).toBe(100_000);
  });

  it("rejects illegal status moves and direct reversal targets", async () => {
    const ctx = await createContext("illegal");
    const posted = await postSalary(ctx, 25_000);

    await expectLedgerError(
      transitionLedgerTransaction({
        transactionId: posted.transaction.id,
        to: "processing",
      }),
      "INVALID_TRANSITION",
    );
    await expectLedgerError(
      transitionLedgerTransaction({
        transactionId: posted.transaction.id,
        to: "failed",
      }),
      "INVALID_TRANSITION",
    );
    await expectLedgerError(
      transitionLedgerTransaction({
        transactionId: posted.transaction.id,
        to: "reversed" as never,
      }),
      "INVALID_TRANSITION",
    );
    await expectLedgerError(
      transitionLedgerTransaction({
        transactionId: posted.transaction.id,
        to: "cancelled" as never,
      }),
      "INVALID_STATUS",
    );
    await expectLedgerError(
      transitionLedgerTransaction({ to: "failed" }),
      "INVALID_INPUT",
    );
    await expectLedgerError(
      transitionLedgerTransaction({
        transactionId: "not-a-uuid",
        to: "failed",
      }),
      "INVALID_INPUT",
    );
    await expectLedgerError(
      transitionLedgerTransaction({
        transactionId: randomUUID(),
        to: "failed",
      }),
      "TRANSACTION_NOT_FOUND",
    );
    await expectLedgerError(
      transitionLedgerTransaction({
        transactionId: posted.transaction.id,
        reference: posted.transaction.reference,
        to: "failed",
      }),
      "INVALID_TRANSITION",
    );
    await expectLedgerError(
      transitionLedgerTransaction({
        reference: `missing:${randomUUID()}`,
        to: "failed",
      }),
      "TRANSACTION_NOT_FOUND",
    );

    // Nothing changed for the untouched transaction.
    const [row] = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.id, posted.transaction.id));
    expect(row.status).toBe("succeeded");
    expect(row.statusReason).toBeNull();

    // A succeeded transaction is only reversed through the reversal service.
    const reversal = await reverseLedgerTransaction({
      transactionId: posted.transaction.id,
    });
    expect(reversal.original.status).toBe("reversed");
    await expectLedgerError(
      transitionLedgerTransaction({
        transactionId: posted.transaction.id,
        to: "succeeded",
      }),
      "INVALID_TRANSITION",
    );
  });

  it("allows only the documented transition pairs", () => {
    expect([...LEDGER_TRANSITION_TARGETS]).toEqual([
      "processing",
      "succeeded",
      "failed",
    ]);
    const expected: Record<string, string[]> = {
      pending: ["processing", "succeeded", "failed"],
      processing: ["succeeded", "failed"],
      succeeded: [],
      failed: [],
      reversed: [],
    };
    const statuses = [
      "pending",
      "processing",
      "succeeded",
      "failed",
      "reversed",
    ] as const;
    for (const from of statuses) {
      for (const to of statuses) {
        const allowed = expected[from].includes(to);
        expect(canTransitionLedgerTransaction(from, to)).toBe(allowed);
        if (allowed) {
          expect(() => assertLedgerTransition(from, to)).not.toThrow();
        } else {
          expect(() => assertLedgerTransition(from, to)).toThrowError(
            /cannot move from/,
          );
        }
      }
    }
  });

  it("collapses concurrent transitions into a single change", async () => {
    const ctx = await createContext("concurrent-status");
    await postSalary(ctx, 100_000);
    const hold = await postLedgerTransaction({
      reference: `trf:${randomUUID()}`,
      type: "beneficiary_transfer",
      status: "processing",
      userId: ctx.user.id,
      amountMinor: 70_000,
      entries: [
        { accountId: ctx.salary.id, direction: "debit", amountMinor: 70_000 },
        {
          accountId: ctx.platform.beneficiary_payout.id,
          direction: "credit",
          amountMinor: 70_000,
        },
      ],
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        transitionLedgerTransaction({
          transactionId: hold.transaction.id,
          to: "succeeded",
        }),
      ),
    );
    expect(results.filter((result) => result.changed)).toHaveLength(1);
    expect(results.filter((result) => !result.changed)).toHaveLength(4);
    expect(new Set(results.map((r) => r.transaction.status))).toEqual(
      new Set(["succeeded"]),
    );
    expect(await getPostedBalance(ctx.salary.id)).toBe(30_000);
    expect(await getPendingHold(ctx.salary.id)).toBe(0);
  });
});
