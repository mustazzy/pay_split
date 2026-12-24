import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { runMigrations } from "@/lib/db/migrate";
import * as schema from "@/lib/db/schema";
import {
  TEST_ADMIN_DATABASE_URL,
  TEST_DB_PORT,
  createTestDb,
  expectPgError,
} from "./helpers/db";

const freshDbName = "paysplit_migration_test";
const freshUrl = `postgres://postgres:postgres@127.0.0.1:${TEST_DB_PORT}/${freshDbName}`;

const expectedTables = [
  "admin_runs",
  "audit_logs",
  "auth_accounts",
  "beneficiaries",
  "jobs",
  "kyc_verifications",
  "ledger_accounts",
  "ledger_entries",
  "ledger_transactions",
  "notifications",
  "rate_limits",
  "salary_accounts",
  "salary_payments",
  "sessions",
  "split_allocations",
  "split_executions",
  "split_rules",
  "transfers",
  "user_profiles",
  "users",
  "verifications",
  "wallets",
  "webhook_events",
];

describe("database migrations", () => {
  let admin: ReturnType<typeof postgres>;
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof createTestDb>["db"];

  beforeAll(async () => {
    admin = postgres(TEST_ADMIN_DATABASE_URL, {
      max: 1,
      prepare: false,
      onnotice: () => {},
    });
    await admin.unsafe(
      `DROP DATABASE IF EXISTS "${freshDbName}" WITH (FORCE)`,
    );
    await admin.unsafe(`CREATE DATABASE "${freshDbName}"`);
    await runMigrations(freshUrl);
    const testDb = createTestDb(freshUrl);
    client = testDb.client;
    db = testDb.db;
  });

  afterAll(async () => {
    await client?.end({ timeout: 5 });
    await admin?.unsafe(
      `DROP DATABASE IF EXISTS "${freshDbName}" WITH (FORCE)`,
    );
    await admin?.end({ timeout: 5 });
  });

  async function createUser(email: string, role: "customer" | "admin" = "customer") {
    const [user] = await db
      .insert(schema.users)
      .values({
        id: crypto.randomUUID(),
        email,
        firstName: "Test",
        lastName: "User",
        name: "Test User",
        role,
      })
      .returning();
    return user;
  }

  async function createWallet(userId: string, name: string) {
    const [wallet] = await db
      .insert(schema.wallets)
      .values({
        userId,
        name,
        category: "savings",
      })
      .returning();
    return wallet;
  }

  it("applies cleanly on a fresh database with all tables, FKs and triggers", async () => {
    const tables = await db.execute<{ table_name: string }>(sql`
      select table_name from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE'
    `);
    const names = tables.map((row) => row.table_name).sort();
    expect(names).toEqual([...expectedTables].sort());

    const fks = await db.execute<{ conname: string }>(sql`
      select conname from pg_constraint
      where contype = 'f'
        and conname in (
          'admin_runs_split_execution_id_fk',
          'split_allocations_ledger_transaction_id_fk',
          'split_allocations_transfer_id_fk'
        )
      order by conname
    `);
    expect(fks.map((row) => row.conname)).toEqual([
      "admin_runs_split_execution_id_fk",
      "split_allocations_ledger_transaction_id_fk",
      "split_allocations_transfer_id_fk",
    ]);

    const triggers = await db.execute<{ tgname: string }>(sql`
      select tgname from pg_trigger
      where not tgisinternal
        and tgname in (
          'ledger_entries_balance_check',
          'ledger_entries_no_update_delete',
          'ledger_transactions_balance_check',
          'wallets_no_hard_delete',
          'beneficiaries_no_hard_delete',
          'split_rules_no_hard_delete',
          'split_executions_no_hard_delete',
          'split_allocations_no_hard_delete',
          'transfers_no_hard_delete',
          'wallets_soft_deleted_immutable',
          'beneficiaries_soft_deleted_immutable',
          'split_rules_soft_deleted_immutable',
          'split_allocations_snapshot_immutable'
        )
      order by tgname
    `);
    expect(triggers.map((row) => row.tgname)).toEqual([
      "beneficiaries_no_hard_delete",
      "beneficiaries_soft_deleted_immutable",
      "ledger_entries_balance_check",
      "ledger_entries_no_update_delete",
      "ledger_transactions_balance_check",
      "split_allocations_no_hard_delete",
      "split_allocations_snapshot_immutable",
      "split_executions_no_hard_delete",
      "split_rules_no_hard_delete",
      "split_rules_soft_deleted_immutable",
      "transfers_no_hard_delete",
      "wallets_no_hard_delete",
      "wallets_soft_deleted_immutable",
    ]);

    // Re-running migrations is a no-op and does not throw.
    await runMigrations(freshUrl);
    const applied = await db.execute<{ count: string }>(sql`
      select count(*)::text as count from drizzle.__drizzle_migrations
    `);
    expect(Number(applied[0]?.count)).toBe(5);
  });

  it("enforces one live split rule per destination, allowing a new rule after soft delete", async () => {
    const user = await createUser("rules@example.test");
    const wallet = await createWallet(user.id, "Rent");

    const [rule] = await db
      .insert(schema.splitRules)
      .values({
        userId: user.id,
        name: "Rent rule",
        destinationType: "wallet",
        walletId: wallet.id,
        method: "fixed",
        value: 50_000,
        priority: 1,
        status: "active",
      })
      .returning();

    await expectPgError(
      db.insert(schema.splitRules).values({
        userId: user.id,
        name: "Duplicate wallet rule",
        destinationType: "wallet",
        walletId: wallet.id,
        method: "percentage",
        value: 1000,
        priority: 2,
        status: "draft",
      }),
      { code: "23505" },
    );

    // One rule per beneficiary too.
    const [beneficiary] = await db
      .insert(schema.beneficiaries)
      .values({
        userId: user.id,
        name: "Landlord",
        category: "rent",
        bankCode: "058",
        bankName: "Guaranty Trust Bank",
        accountNumberMasked: "******1234",
        accountNumberEncrypted: "enc:placeholder",
      })
      .returning();

    await db.insert(schema.splitRules).values({
      userId: user.id,
      name: "Landlord rule",
      destinationType: "beneficiary",
      beneficiaryId: beneficiary.id,
      method: "percentage",
      value: 2500,
      priority: 1,
      status: "active",
    });

    await expectPgError(
      db.insert(schema.splitRules).values({
        userId: user.id,
        name: "Duplicate beneficiary rule",
        destinationType: "beneficiary",
        beneficiaryId: beneficiary.id,
        method: "fixed",
        value: 10_000,
        priority: 2,
        status: "active",
      }),
      { code: "23505" },
    );

    // Soft-deleting the old rule frees the destination for a new live rule.
    await db
      .update(schema.splitRules)
      .set({ deletedAt: new Date() })
      .where(sql`${schema.splitRules.id} = ${rule.id}`);

    const [replacement] = await db
      .insert(schema.splitRules)
      .values({
        userId: user.id,
        name: "New rent rule",
        destinationType: "wallet",
        walletId: wallet.id,
        method: "percentage",
        value: 2000,
        priority: 1,
        status: "active",
      })
      .returning();
    expect(replacement.id).toBeTruthy();
  });

  it("validates split rule destination, method/value and priority constraints", async () => {
    const user = await createUser("rule-checks@example.test");
    const wallet = await createWallet(user.id, "Savings");

    // percentage out of range
    await expectPgError(
      db.insert(schema.splitRules).values({
        userId: user.id,
        name: "Bad percent",
        destinationType: "wallet",
        walletId: wallet.id,
        method: "percentage",
        value: 10001,
        priority: 1,
        status: "active",
      }),
      { code: "23514" },
    );

    // fixed zero
    await expectPgError(
      db.insert(schema.splitRules).values({
        userId: user.id,
        name: "Zero fixed",
        destinationType: "wallet",
        walletId: wallet.id,
        method: "fixed",
        value: 0,
        priority: 1,
        status: "active",
      }),
      { code: "23514" },
    );

    // priority out of range
    await expectPgError(
      db.insert(schema.splitRules).values({
        userId: user.id,
        name: "Bad priority",
        destinationType: "wallet",
        walletId: wallet.id,
        method: "fixed",
        value: 100,
        priority: 11,
        status: "active",
      }),
      { code: "23514" },
    );

    // destination type/id mismatch
    await expectPgError(
      db.insert(schema.splitRules).values({
        userId: user.id,
        name: "Wrong destination",
        destinationType: "wallet",
        beneficiaryId: null,
        method: "fixed",
        value: 100,
        priority: 1,
        status: "active",
      }),
      { code: "23514" },
    );
  });

  it("enforces unique provider refs, idempotency keys, webhook ids and executions", async () => {
    const user = await createUser("uniques@example.test");

    await expectPgError(
      db.insert(schema.users).values({
        id: crypto.randomUUID(),
        email: "uniques@example.test",
        firstName: "Other",
        lastName: "User",
        name: "Other User",
      }),
      { code: "23505" },
    );

    // Auth account (provider, account) unique.
    await db.insert(schema.authAccounts).values({
      id: crypto.randomUUID(),
      accountId: "acct-1",
      providerId: "credential",
      userId: user.id,
      password: "hash",
    });
    await expectPgError(
      db.insert(schema.authAccounts).values({
        id: crypto.randomUUID(),
        accountId: "acct-1",
        providerId: "credential",
        userId: user.id,
        password: "hash",
      }),
      { code: "23505" },
    );

    // Salary account + payments.
    const [account] = await db
      .insert(schema.salaryAccounts)
      .values({
        userId: user.id,
        providerReference: "salacct-ref-1",
        status: "active",
      })
      .returning();
    await expectPgError(
      db.insert(schema.salaryAccounts).values({
        userId: user.id,
        providerReference: "salacct-ref-2",
        status: "active",
      }),
      { code: "23505" },
    );

    const [payment] = await db
      .insert(schema.salaryPayments)
      .values({
        userId: user.id,
        salaryAccountId: account.id,
        providerTransactionId: "tx-1",
        providerReference: "ref-1",
        amountMinor: 500_000,
        status: "confirmed",
      })
      .returning();

    await expectPgError(
      db.insert(schema.salaryPayments).values({
        userId: user.id,
        salaryAccountId: account.id,
        providerTransactionId: "tx-1",
        providerReference: "ref-2",
        amountMinor: 500_000,
        status: "confirmed",
      }),
      { code: "23505" },
    );
    await expectPgError(
      db.insert(schema.salaryPayments).values({
        userId: user.id,
        salaryAccountId: account.id,
        providerTransactionId: "tx-2",
        providerReference: "ref-1",
        amountMinor: 500_000,
        status: "confirmed",
      }),
      { code: "23505" },
    );

    // One automatic/admin split execution per salary payment; manual executions are separate.
    await db.insert(schema.splitExecutions).values({
      userId: user.id,
      salaryPaymentId: payment.id,
      trigger: "automatic",
      reference: "split:auto:tx-1",
      idempotencyKey: "split:auto:tx-1",
      sourceAmountMinor: 500_000,
    });
    await expectPgError(
      db.insert(schema.splitExecutions).values({
        userId: user.id,
        salaryPaymentId: payment.id,
        trigger: "admin",
        reference: "split:admin:tx-1",
        idempotencyKey: "split:admin:tx-1",
        sourceAmountMinor: 500_000,
      }),
      { code: "23505" },
    );
    const manual = await db
      .insert(schema.splitExecutions)
      .values([
        {
          userId: user.id,
          salaryPaymentId: null,
          trigger: "manual",
          reference: "split:manual:1",
          idempotencyKey: "manual:u:1",
          sourceAmountMinor: 100_000,
        },
        {
          userId: user.id,
          salaryPaymentId: null,
          trigger: "manual",
          reference: "split:manual:2",
          idempotencyKey: "manual:u:2",
          sourceAmountMinor: 50_000,
        },
      ])
      .returning();
    expect(manual).toHaveLength(2);

    // Webhooks unique per (provider, event_id).
    await db.insert(schema.webhookEvents).values({
      provider: "hepaid",
      eventId: "evt-1",
      eventType: "virtual_account.credited",
      payload: { ok: true },
    });
    await expectPgError(
      db.insert(schema.webhookEvents).values({
        provider: "hepaid",
        eventId: "evt-1",
        eventType: "virtual_account.credited",
        payload: { ok: true },
      }),
      { code: "23505" },
    );
    // Different provider with the same event id is allowed.
    await db.insert(schema.webhookEvents).values({
      provider: "other",
      eventId: "evt-1",
      eventType: "test",
      payload: {},
    });

    // Notifications event_key unique; jobs dedupe_key unique.
    await db.insert(schema.notifications).values({
      userId: user.id,
      eventKey: "welcome:1",
      type: "welcome",
      recipient: "uniques@example.test",
    });
    await expectPgError(
      db.insert(schema.notifications).values({
        userId: user.id,
        eventKey: "welcome:1",
        type: "welcome",
        recipient: "uniques@example.test",
      }),
      { code: "23505" },
    );
    await db.insert(schema.jobs).values({
      type: "email",
      dedupeKey: "job:1",
    });
    await expectPgError(
      db.insert(schema.jobs).values({ type: "email", dedupeKey: "job:1" }),
      { code: "23505" },
    );

    // Ledger transactions: (type, idempotency_key) unique where key is not null.
    const [cash] = await db
      .insert(schema.ledgerAccounts)
      .values({
        code: `test_cash_${user.id}`,
        name: "Test cash",
        type: "asset",
        normalBalance: "debit",
      })
      .returning();
    const [salary] = await db
      .insert(schema.ledgerAccounts)
      .values({
        code: `user_salary:${user.id}`,
        name: "Test salary",
        type: "liability",
        normalBalance: "credit",
      })
      .returning();

    async function postBalanced(key: string, type: "salary_received" | "fee") {
      return db.transaction(async (tx) => {
        const [ltx] = await tx
          .insert(schema.ledgerTransactions)
          .values({
            reference: `ref:${key}:${crypto.randomUUID()}`,
            idempotencyKey: key,
            type,
            userId: user.id,
            amountMinor: 1_000,
            status: "succeeded",
          })
          .returning();
        await tx.insert(schema.ledgerEntries).values([
          {
            transactionId: ltx.id,
            accountId: cash.id,
            direction: "debit",
            amountMinor: 1_000,
          },
          {
            transactionId: ltx.id,
            accountId: salary.id,
            direction: "credit",
            amountMinor: 1_000,
          },
        ]);
        return ltx;
      });
    }

    await postBalanced("idem-1", "salary_received");
    await expectPgError(postBalanced("idem-1", "salary_received"), {
      code: "23505",
    });
    // Same key under a different type is allowed by the composite unique index.
    const feeTx = await postBalanced("idem-1", "fee");
    expect(feeTx.id).toBeTruthy();
  });

  it("enforces double-entry ledger balance and immutability at commit", async () => {
    const user = await createUser("ledger@example.test");
    const [cash] = await db
      .insert(schema.ledgerAccounts)
      .values({
        code: `ledger_cash_${user.id}`,
        name: "Cash",
        type: "asset",
        normalBalance: "debit",
      })
      .returning();
    const [salary] = await db
      .insert(schema.ledgerAccounts)
      .values({
        code: `user_salary:${user.id}`,
        name: "Salary",
        type: "liability",
        normalBalance: "credit",
      })
      .returning();

    type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
    async function createTx(
      tx: DbTransaction,
      status: "succeeded" | "pending" = "succeeded",
    ) {
      const [created] = await tx
        .insert(schema.ledgerTransactions)
        .values({
          reference: `ref:${crypto.randomUUID()}`,
          type: "salary_received",
          status,
          userId: user.id,
          amountMinor: 2_000,
        })
        .returning();
      return created;
    }

    // Balanced transaction commits.
    const balanced = await db.transaction(async (tx) => {
      const ltx = await createTx(tx);
      await tx.insert(schema.ledgerEntries).values([
        {
          transactionId: ltx.id,
          accountId: cash.id,
          direction: "debit",
          amountMinor: 2_000,
        },
        {
          transactionId: ltx.id,
          accountId: salary.id,
          direction: "credit",
          amountMinor: 2_000,
        },
      ]);
      return ltx;
    });
    expect(balanced.id).toBeTruthy();

    // Unbalanced transaction fails at commit and rolls back.
    await expectPgError(
      db.transaction(async (tx) => {
        const ltx = await createTx(tx);
        await tx.insert(schema.ledgerEntries).values([
          {
            transactionId: ltx.id,
            accountId: cash.id,
            direction: "debit",
            amountMinor: 2_000,
          },
          {
            transactionId: ltx.id,
            accountId: salary.id,
            direction: "credit",
            amountMinor: 1_999,
          },
        ]);
      }),
      { code: "23514", message: /unbalanced/ },
    );

    // Single-entry transaction fails at commit.
    await expectPgError(
      db.transaction(async (tx) => {
        const ltx = await createTx(tx);
        await tx.insert(schema.ledgerEntries).values({
          transactionId: ltx.id,
          accountId: cash.id,
          direction: "debit",
          amountMinor: 2_000,
        });
      }),
      { code: "23514", message: /at least 2 entries/ },
    );

    // Transaction with zero entries fails at commit.
    await expectPgError(
      db.transaction(async (tx) => {
        await createTx(tx);
      }),
      { code: "23514", message: /at least 2 entries/ },
    );

    const entries = await db
      .select()
      .from(schema.ledgerEntries)
      .where(sql`${schema.ledgerEntries.transactionId} = ${balanced.id}`);
    expect(entries).toHaveLength(2);

    // Entries are immutable: no update or delete.
    await expectPgError(
      db
        .update(schema.ledgerEntries)
        .set({ amountMinor: 1 })
        .where(sql`${schema.ledgerEntries.id} = ${entries[0].id}`),
      { code: "23514", message: /immutable/ },
    );
    await expectPgError(
      db
        .delete(schema.ledgerEntries)
        .where(sql`${schema.ledgerEntries.id} = ${entries[0].id}`),
      { code: "23514", message: /immutable/ },
    );

    // One reversal per original transaction.
    await db.transaction(async (tx) => {
      const reversal = await tx
        .insert(schema.ledgerTransactions)
        .values({
          reference: `rev:${balanced.id}`,
          type: "reversal",
          status: "succeeded",
          userId: user.id,
          amountMinor: 2_000,
          reversesTransactionId: balanced.id,
        })
        .returning()
        .then((rows) => rows[0]);
      await tx.insert(schema.ledgerEntries).values([
        {
          transactionId: reversal.id,
          accountId: cash.id,
          direction: "credit",
          amountMinor: 2_000,
        },
        {
          transactionId: reversal.id,
          accountId: salary.id,
          direction: "debit",
          amountMinor: 2_000,
        },
      ]);
    });
    await expectPgError(
      db.transaction(async (tx) => {
        const reversal = await tx
          .insert(schema.ledgerTransactions)
          .values({
            reference: `rev2:${balanced.id}`,
            type: "reversal",
            status: "succeeded",
            userId: user.id,
            amountMinor: 2_000,
            reversesTransactionId: balanced.id,
          })
          .returning()
          .then((rows) => rows[0]);
        await tx.insert(schema.ledgerEntries).values([
          {
            transactionId: reversal.id,
            accountId: cash.id,
            direction: "credit",
            amountMinor: 2_000,
          },
          {
            transactionId: reversal.id,
            accountId: salary.id,
            direction: "debit",
            amountMinor: 2_000,
          },
        ]);
      }),
      { code: "23505" },
    );
  });
});
