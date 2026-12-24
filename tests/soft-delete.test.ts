import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import {
  isActiveRow,
  isSoftDeleted,
  softDeleteFields,
} from "@/lib/db/soft-delete";
import { createTestDb, expectPgError } from "./helpers/db";

const { db, client } = createTestDb();
const userId = randomUUID();

afterAll(async () => {
  await db.execute(
    sql`ALTER TABLE "transfers" DISABLE TRIGGER "transfers_no_hard_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "split_allocations" DISABLE TRIGGER "split_allocations_no_hard_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "split_executions" DISABLE TRIGGER "split_executions_no_hard_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "split_rules" DISABLE TRIGGER "split_rules_no_hard_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "beneficiaries" DISABLE TRIGGER "beneficiaries_no_hard_delete"`,
  );
  await db.execute(
    sql`ALTER TABLE "wallets" DISABLE TRIGGER "wallets_no_hard_delete"`,
  );
  try {
    await db.delete(schema.transfers).where(eq(schema.transfers.userId, userId));
    await db
      .delete(schema.splitAllocations)
      .where(
        sql`${schema.splitAllocations.executionId} in (select id from ${schema.splitExecutions} where ${schema.splitExecutions.userId} = ${userId})`,
      );
    await db
      .delete(schema.splitExecutions)
      .where(eq(schema.splitExecutions.userId, userId));
    await db.delete(schema.splitRules).where(eq(schema.splitRules.userId, userId));
    await db
      .delete(schema.beneficiaries)
      .where(eq(schema.beneficiaries.userId, userId));
    await db.delete(schema.wallets).where(eq(schema.wallets.userId, userId));
    await db.delete(schema.users).where(eq(schema.users.id, userId));
  } finally {
    await db.execute(
      sql`ALTER TABLE "wallets" ENABLE TRIGGER "wallets_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "beneficiaries" ENABLE TRIGGER "beneficiaries_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "split_rules" ENABLE TRIGGER "split_rules_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "split_executions" ENABLE TRIGGER "split_executions_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "split_allocations" ENABLE TRIGGER "split_allocations_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "transfers" ENABLE TRIGGER "transfers_no_hard_delete"`,
    );
  }
  await client.end({ timeout: 5 });
});

describe("soft-delete helpers", () => {
  it("marks rows deleted and reports active/deleted state", () => {
    const now = new Date("2026-12-21T12:00:00.000Z");
    const fields = softDeleteFields(now);
    expect(fields).toEqual({ deletedAt: now, updatedAt: now });
    expect(isSoftDeleted({ deletedAt: now })).toBe(true);
    expect(isSoftDeleted({ deletedAt: null })).toBe(false);
    expect(isActiveRow({ deletedAt: null })).toBe(true);
    expect(isActiveRow({ deletedAt: now })).toBe(false);
  });
});

describe("soft-delete and history immutability triggers", () => {
  it("keeps destinations and rules soft-deleted and immutable instead of hard-deleting", async () => {
    await db.insert(schema.users).values({
      id: userId,
      email: `soft-delete-${userId}@example.test`,
      firstName: "Ada",
      lastName: "Lovelace",
      name: "Ada Lovelace",
    });

    const [wallet] = await db
      .insert(schema.wallets)
      .values({ userId, name: "Rent", category: "rent" })
      .returning();
    const [beneficiary] = await db
      .insert(schema.beneficiaries)
      .values({
        userId,
        name: "Landlord",
        category: "rent",
        bankCode: "058",
        bankName: "Guaranty Trust Bank",
        accountNumberMasked: "••••••6789",
        accountNumberEncrypted: "placeholder",
      })
      .returning();
    const [rule] = await db
      .insert(schema.splitRules)
      .values({
        userId,
        name: "Rent rule",
        destinationType: "wallet",
        walletId: wallet.id,
        method: "fixed",
        value: 50_000,
        priority: 1,
        status: "active",
      })
      .returning();

    // Soft delete succeeds and keeps the row for history.
    const deletedAt = new Date();
    await db
      .update(schema.wallets)
      .set({ deletedAt, updatedAt: deletedAt })
      .where(eq(schema.wallets.id, wallet.id));
    await db
      .update(schema.beneficiaries)
      .set({ deletedAt, updatedAt: deletedAt })
      .where(eq(schema.beneficiaries.id, beneficiary.id));
    await db
      .update(schema.splitRules)
      .set({ deletedAt, updatedAt: deletedAt })
      .where(eq(schema.splitRules.id, rule.id));

    for (const [table, id] of [
      [schema.wallets, wallet.id],
      [schema.beneficiaries, beneficiary.id],
      [schema.splitRules, rule.id],
    ] as const) {
      const rows = await db
        .select()
        .from(table)
        .where(eq(table.id, id));
      expect(rows).toHaveLength(1);
      expect(rows[0].deletedAt).not.toBeNull();

      await expectPgError(
        db.delete(table).where(eq(table.id, id)),
        { code: "23514", message: /kept for history; soft-delete/ },
      );
      await expectPgError(
        db
          .update(table)
          .set({ name: "Resurrected" })
          .where(eq(table.id, id)),
        { code: "23514", message: /soft-deleted and immutable/ },
      );
    }

    // Clearing deleted_at is also blocked.
    await expectPgError(
      db
        .update(schema.wallets)
        .set({ deletedAt: null })
        .where(eq(schema.wallets.id, wallet.id)),
      { code: "23514", message: /soft-deleted and immutable/ },
    );

    // Execution/allocation history keeps the rule and destination snapshots.
    const [execution] = await db
      .insert(schema.splitExecutions)
      .values({
        userId,
        trigger: "automatic",
        reference: `exec:${userId}`,
        sourceAmountMinor: 100_000,
      })
      .returning();
    const [allocation] = await db
      .insert(schema.splitAllocations)
      .values({
        executionId: execution.id,
        ruleId: rule.id,
        idempotencyRef: `alloc:${userId}`,
        ruleName: rule.name,
        destinationType: "wallet",
        destinationId: wallet.id,
        destinationName: wallet.name,
        method: "fixed",
        value: 50_000,
        priority: 1,
        requestedMinor: 50_000,
        availableBeforeMinor: 100_000,
        allocatedMinor: 50_000,
        status: "succeeded",
      })
      .returning();

    await expectPgError(
      db
        .update(schema.splitAllocations)
        .set({ ruleName: "Edited later" })
        .where(eq(schema.splitAllocations.id, allocation.id)),
      { code: "23514", message: /snapshots are immutable/ },
    );
    await expectPgError(
      db
        .update(schema.splitAllocations)
        .set({ destinationName: "Edited destination" })
        .where(eq(schema.splitAllocations.id, allocation.id)),
      { code: "23514", message: /snapshots are immutable/ },
    );
    // Outcome fields remain mutable.
    const [updatedAllocation] = await db
      .update(schema.splitAllocations)
      .set({ status: "reversed", reason: "reversal" })
      .where(eq(schema.splitAllocations.id, allocation.id))
      .returning();
    expect(updatedAllocation.status).toBe("reversed");

    await expectPgError(
      db
        .delete(schema.splitAllocations)
        .where(eq(schema.splitAllocations.id, allocation.id)),
      { code: "23514", message: /kept for history; soft-delete/ },
    );
    await expectPgError(
      db
        .delete(schema.splitExecutions)
        .where(eq(schema.splitExecutions.id, execution.id)),
      { code: "23514", message: /kept for history; soft-delete/ },
    );

    // A new live rule can be created for the same destination after soft delete.
    const [replacement] = await db
      .insert(schema.splitRules)
      .values({
        userId,
        name: "New rent rule",
        destinationType: "wallet",
        walletId: wallet.id,
        method: "percentage",
        value: 1000,
        priority: 2,
        status: "draft",
      })
      .returning();
    expect(replacement.deletedAt).toBeNull();
  });
});
