import { afterAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { seedDemoCustomer } from "@/lib/db/demo-seed";
import * as schema from "@/lib/db/schema";
import { TEST_DATABASE_URL, createTestDb } from "./helpers/db";

const encryptionKey = "a".repeat(64);

describe("seedDemoCustomer", () => {
  const { db, client } = createTestDb();

  afterAll(async () => {
    await client.end({ timeout: 5 });
  });

  it("creates an approved demo customer with account, wallets, beneficiaries and active rules", async () => {
    const email = `demo-${crypto.randomUUID()}@paysplit.test`;
    const input = {
      email,
      password: "DemoPass123!",
      firstName: "Ada",
      lastName: "Demo",
      phone: "+2348012345678",
      encryptionKey,
    };

    const first = await seedDemoCustomer(TEST_DATABASE_URL, input);
    expect(first.customer.created).toBe(true);
    expect(first.wallets).toBe(3);
    expect(first.beneficiaries).toBe(2);
    expect(first.rules).toBe(5);

    const [user] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, email));
    expect(user.emailVerified).toBe(true);
    expect(user.role).toBe("customer");

    const [profile] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.id));
    expect(profile.kycStatus).toBe("approved");

    const [account] = await db
      .select()
      .from(schema.salaryAccounts)
      .where(eq(schema.salaryAccounts.userId, user.id));
    expect(account.status).toBe("active");
    expect(account.accountNumber).toBeTruthy();

    const wallets = await db
      .select()
      .from(schema.wallets)
      .where(eq(schema.wallets.userId, user.id));
    expect(wallets).toHaveLength(3);

    const beneficiaries = await db
      .select()
      .from(schema.beneficiaries)
      .where(eq(schema.beneficiaries.userId, user.id));
    expect(beneficiaries).toHaveLength(2);
    expect(beneficiaries[0].accountNumberMasked).toMatch(/^••••••\d{4}$/);
    expect(beneficiaries[0].accountNumberEncrypted).not.toContain("0123456");

    const rules = await db
      .select()
      .from(schema.splitRules)
      .where(
        and(
          eq(schema.splitRules.userId, user.id),
          eq(schema.splitRules.status, "active"),
        ),
      );
    expect(rules).toHaveLength(5);

    const second = await seedDemoCustomer(TEST_DATABASE_URL, input);
    expect(second.customer.created).toBe(false);
    expect(second.wallets).toBe(0);
    expect(second.beneficiaries).toBe(0);
    expect(second.rules).toBe(0);
  });
});
