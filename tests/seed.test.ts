import { afterAll, describe, expect, it } from "vitest";
import { verifyPassword } from "better-auth/crypto";
import { and, eq, sql } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import { seedDatabase } from "@/lib/db/seed";
import { TEST_DATABASE_URL, createTestDb } from "./helpers/db";

const adminInput = {
  email: "seed-admin@paysplit.test",
  password: "AdminPass123!",
  firstName: "PaySplit",
  lastName: "Admin",
  phone: "+2348000000000",
};

describe("seedDatabase", () => {
  const { db, client } = createTestDb();

  afterAll(async () => {
    await client.end({ timeout: 5 });
  });

  it("creates the admin user with a Better Auth credential account and platform ledger accounts", async () => {
    // Self-contained: other test files may have created users/accounts already.
    // The demo-seed test leaves users with wallets, beneficiaries and rules that
    // reference users with ON DELETE RESTRICT, so truncate the whole dependency
    // tree to start from a clean slate.
    await db.delete(schema.rateLimits);
    await db.execute(sql`TRUNCATE TABLE "users" CASCADE`);
    await db.execute(sql`TRUNCATE TABLE "ledger_accounts" CASCADE`);

    const result = await seedDatabase(TEST_DATABASE_URL, adminInput);
    expect(result.admin.created).toBe(true);
    expect(result.admin.email).toBe(adminInput.email);
    expect(result.platformAccountsSeeded.sort()).toEqual([
      "beneficiary_payout",
      "fee_expense",
      "platform_cash",
      "platform_fees",
      "rounding_residual",
    ]);

    const [user] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, adminInput.email));
    expect(user.id).toBe(result.admin.userId);
    expect(user.role).toBe("admin");
    expect(user.emailVerified).toBe(true);
    expect(user.firstName).toBe(adminInput.firstName);
    expect(user.lastName).toBe(adminInput.lastName);
    expect(user.name).toBe("PaySplit Admin");

    const [account] = await db
      .select()
      .from(schema.authAccounts)
      .where(
        and(
          eq(schema.authAccounts.userId, user.id),
          eq(schema.authAccounts.providerId, "credential"),
        ),
      );
    expect(account.accountId).toBe(user.id);
    expect(account.password).toBeTruthy();
    expect(
      await verifyPassword({
        hash: account.password!,
        password: adminInput.password,
      }),
    ).toBe(true);
    expect(
      await verifyPassword({
        hash: account.password!,
        password: "wrong-password",
      }),
    ).toBe(false);

    const [profile] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.id));
    expect(profile.phone).toBe(adminInput.phone);

    const accounts = await db
      .select()
      .from(schema.ledgerAccounts)
      .where(eq(schema.ledgerAccounts.ownerType, "platform"));
    const byCode = Object.fromEntries(accounts.map((a) => [a.code, a]));
    expect(byCode.platform_cash).toMatchObject({
      type: "asset",
      normalBalance: "debit",
    });
    expect(byCode.beneficiary_payout).toMatchObject({
      type: "liability",
      normalBalance: "credit",
    });
    expect(byCode.platform_fees).toMatchObject({
      type: "income",
      normalBalance: "credit",
    });
    expect(byCode.fee_expense).toMatchObject({
      type: "expense",
      normalBalance: "debit",
    });
    expect(byCode.rounding_residual).toMatchObject({
      type: "equity",
      normalBalance: "credit",
    });
  });

  it("is idempotent on re-run: same user, one credential account, no duplicate ledger accounts", async () => {
    const first = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, adminInput.email));
    const second = await seedDatabase(TEST_DATABASE_URL, {
      ...adminInput,
      firstName: "Updated",
      password: "NewAdminPass456!",
    });
    expect(second.admin.created).toBe(false);
    expect(second.admin.userId).toBe(first[0].id);
    expect(second.platformAccountsSeeded).toEqual([]);

    const users = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, adminInput.email));
    expect(users).toHaveLength(1);
    expect(users[0].firstName).toBe("Updated");
    expect(users[0].role).toBe("admin");

    const accounts = await db
      .select()
      .from(schema.authAccounts)
      .where(eq(schema.authAccounts.userId, first[0].id));
    expect(accounts).toHaveLength(1);
    expect(
      await verifyPassword({
        hash: accounts[0].password!,
        password: "NewAdminPass456!",
      }),
    ).toBe(true);

    const ledgerAccounts = await db
      .select()
      .from(schema.ledgerAccounts)
      .where(eq(schema.ledgerAccounts.ownerType, "platform"));
    expect(ledgerAccounts).toHaveLength(5);
  });

  it("elevates an existing customer with the same seeded email to admin", async () => {
    const email = "existing-customer@example.test";
    await db.insert(schema.users).values({
      id: crypto.randomUUID(),
      email,
      firstName: "Existing",
      lastName: "Customer",
      name: "Existing Customer",
      role: "customer",
    });

    const result = await seedDatabase(TEST_DATABASE_URL, {
      ...adminInput,
      email,
      password: "CustomerToAdmin123!",
    });
    expect(result.admin.created).toBe(false);

    const [user] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, email));
    expect(user.role).toBe("admin");
    expect(user.emailVerified).toBe(true);

    const [account] = await db
      .select()
      .from(schema.authAccounts)
      .where(eq(schema.authAccounts.userId, user.id));
    expect(
      await verifyPassword({
        hash: account.password!,
        password: "CustomerToAdmin123!",
      }),
    ).toBe(true);
  });

  it("rejects invalid seed input without writing anything", async () => {
    const email = "invalid-seed@example.test";
    await expect(
      seedDatabase(TEST_DATABASE_URL, { ...adminInput, email, password: "short" }),
    ).rejects.toThrow();
    await expect(
      seedDatabase(TEST_DATABASE_URL, { ...adminInput, email: "not-an-email" }),
    ).rejects.toThrow();
    await expect(
      seedDatabase(TEST_DATABASE_URL, { ...adminInput, email, firstName: "  " }),
    ).rejects.toThrow();

    const users = await db
      .select()
      .from(schema.users)
      .where(sql`${schema.users.email} = ${email}`);
    expect(users).toHaveLength(0);
  });
});
