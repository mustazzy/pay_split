import { afterAll, afterEach, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { createAdminPayIn } from "@/lib/admin/payins";
import { setHePaidProvider } from "@/lib/hepaid/provider";
import { protectBeneficiaryAccountNumber } from "@/lib/beneficiaries/protection";
import * as schema from "@/lib/db/schema";
import { recordSalaryCredit } from "@/lib/salary-payments/service";
import { planSplit } from "@/lib/splits/planner";
import { createTestDb } from "./helpers/db";
import { createStubHePaidProvider } from "./stubs/hepaid-provider";

const { db, client } = createTestDb();

afterAll(async () => {
  await client.end({ timeout: 5 });
});

afterEach(() => {
  setHePaidProvider(null);
});

async function createApprovedCustomer() {
  const userId = crypto.randomUUID();
  const email = `reliability-${userId}@example.test`;
  await db.insert(schema.users).values({
    id: userId,
    email,
    firstName: "Ada",
    lastName: "Tester",
    name: "Ada Tester",
    emailVerified: true,
    role: "customer",
  });
  await db.insert(schema.userProfiles).values({
    userId,
    countryCode: "NG",
    phone: "08012345678",
    phoneE164: "+2348012345678",
    kycStatus: "approved",
  });
  const [account] = await db
    .insert(schema.salaryAccounts)
    .values({
      userId,
      provider: "hepaid",
      providerAccountId: `va-${userId}`,
      providerReference: `salary_${userId}`,
      currency: "NGN",
      bankCode: "035",
      bankName: "Wema Bank",
      accountNumber: "0012345678",
      accountName: "Ada Tester",
      status: "active",
      provisionedAt: new Date(),
    })
    .returning();
  return { userId, email, account };
}

async function createAdmin() {
  const userId = crypto.randomUUID();
  await db.insert(schema.users).values({
    id: userId,
    email: `reliability-admin-${userId}@example.test`,
    firstName: "Admin",
    lastName: "Tester",
    name: "Admin Tester",
    emailVerified: true,
    role: "admin",
  });
  return userId;
}

async function assertLedgerBalanced(transactionIds: string[]) {
  if (transactionIds.length === 0) return;
  const entries = await db
    .select({
      transactionId: schema.ledgerEntries.transactionId,
      direction: schema.ledgerEntries.direction,
      amountMinor: schema.ledgerEntries.amountMinor,
    })
    .from(schema.ledgerEntries)
    .where(inArray(schema.ledgerEntries.transactionId, transactionIds));
  const totals = new Map<string, { debit: number; credit: number }>();
  for (const entry of entries) {
    const current = totals.get(entry.transactionId) ?? { debit: 0, credit: 0 };
    if (entry.direction === "debit") current.debit += entry.amountMinor;
    else current.credit += entry.amountMinor;
    totals.set(entry.transactionId, current);
  }
  for (const [transactionId, total] of totals) {
    expect(total.debit, `ledger transaction ${transactionId}`).toBe(
      total.credit,
    );
  }
}

describe("split reliability", () => {
  it("mixes fixed and percentage rules and skips a rule with insufficient funds", () => {
    const plan = planSplit(1_000_000, 1_000_000, [
      {
        id: "rule-fixed",
        name: "Rent",
        destinationType: "wallet",
        destinationId: "wallet-1",
        destinationName: "Rent",
        method: "fixed",
        value: 400_000,
        priority: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "rule-percent",
        name: "Mum",
        destinationType: "beneficiary",
        destinationId: "beneficiary-1",
        destinationName: "Mum",
        method: "percentage",
        value: 5_000,
        priority: 2,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "rule-skip",
        name: "Savings",
        destinationType: "wallet",
        destinationId: "wallet-2",
        destinationName: "Savings",
        method: "fixed",
        value: 900_000,
        priority: 3,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ]);

    expect(plan.allocations.map((allocation) => allocation.status)).toEqual([
      "planned",
      "planned",
      "skipped",
    ]);
    expect(plan.allocations[1]).toMatchObject({
      requestedMinor: 500_000,
      allocatedMinor: 500_000,
    });
    expect(plan.allocations[2]).toMatchObject({
      requestedMinor: 900_000,
      allocatedMinor: 0,
      skipReason: "insufficient_funds",
    });
    expect(plan.totalAllocatedMinor).toBe(900_000);
    expect(plan.skippedMinor).toBe(900_000);
    expect(plan.remainderMinor).toBe(100_000);
  });

  it("keeps the ledger balanced after a mixed admin pay-in and split", async () => {
    const adminUserId = await createAdmin();
    const customer = await createApprovedCustomer();
    const stub = createStubHePaidProvider();
    setHePaidProvider(stub.provider);

    const [walletOne] = await db
      .insert(schema.wallets)
      .values({ userId: customer.userId, name: "Rent", category: "rent" })
      .returning();
    const [walletTwo] = await db
      .insert(schema.wallets)
      .values({ userId: customer.userId, name: "Savings", category: "savings" })
      .returning();
    const protectedAccount =
      protectBeneficiaryAccountNumber("0123456789");
    const [beneficiary] = await db
      .insert(schema.beneficiaries)
      .values({
        userId: customer.userId,
        name: "Mum",
        category: "family",
        bankCode: "058",
        bankName: "Guaranty Trust Bank",
        accountNumberMasked: protectedAccount.accountNumberMasked,
        accountNumberEncrypted: protectedAccount.accountNumberEncrypted,
        accountName: "ADA OBI",
      })
      .returning();

    await db.insert(schema.splitRules).values([
      {
        userId: customer.userId,
        name: "Rent rule",
        destinationType: "wallet",
        walletId: walletOne.id,
        method: "fixed",
        value: 400_000,
        priority: 1,
        status: "active",
        activatedAt: new Date(),
      },
      {
        userId: customer.userId,
        name: "Mum rule",
        destinationType: "beneficiary",
        beneficiaryId: beneficiary.id,
        method: "percentage",
        value: 5_000,
        priority: 2,
        status: "active",
        activatedAt: new Date(),
      },
      {
        userId: customer.userId,
        name: "Savings rule",
        destinationType: "wallet",
        walletId: walletTwo.id,
        method: "fixed",
        value: 900_000,
        priority: 3,
        status: "active",
        activatedAt: new Date(),
      },
    ]);

    const result = await createAdminPayIn({
      adminUserId,
      userId: customer.userId,
      amountMinor: 1_000_000,
    });

    const allocations = result.run.splitExecution?.allocations ?? [];
    expect(allocations).toHaveLength(3);
    expect(allocations[0].status).toBe("succeeded");
    expect(allocations[1].requestedMinor).toBe(500_000);
    expect(allocations[1].allocatedMinor).toBe(500_000);
    expect(allocations[2]).toMatchObject({
      status: "skipped",
      allocatedMinor: 0,
      skipReason: "insufficient_funds",
    });
    expect(result.run.splitExecution?.remainderMinor).toBe(100_000);

    const ledgerRows = await db
      .select({ id: schema.ledgerTransactions.id })
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.userId, customer.userId));
    expect(ledgerRows.length).toBeGreaterThanOrEqual(3);
    await assertLedgerBalanced(ledgerRows.map((row) => row.id));
  });

  it("records a duplicate salary credit exactly once", async () => {
    const customer = await createApprovedCustomer();
    const transaction = {
      id: `dup-${crypto.randomUUID()}`,
      reference: `dup-ref-${crypto.randomUUID()}`,
      mode: "Test" as const,
      status: "Succeeded" as const,
      amount: 250_000,
      currency: "NGN",
      amountPaid: 250_000,
      amountRefunded: 0,
      fee: 0,
      feeBearer: "Organization" as const,
      amountDue: 250_000,
      paidAt: new Date().toISOString(),
      failureReason: null,
      source: "VirtualAccount" as const,
      virtualAccountId: customer.account.providerAccountId,
      walletId: null,
      sender: null,
      createdAt: new Date().toISOString(),
    };

    const first = await recordSalaryCredit({
      transaction,
      salaryAccount: customer.account,
    });
    const second = await recordSalaryCredit({
      transaction,
      salaryAccount: customer.account,
    });

    expect(first.outcome).toBe("processed");
    expect(second.outcome).toBe("processed");
    expect(second.salaryPaymentId).toBe(first.salaryPaymentId);

    const payments = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, customer.userId));
    expect(payments).toHaveLength(1);

    const executions = await db
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.userId, customer.userId));
    expect(executions.length).toBeLessThanOrEqual(1);

    const ledgerRows = await db
      .select({ id: schema.ledgerTransactions.id })
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.userId, customer.userId));
    expect(ledgerRows).toHaveLength(1);
    await assertLedgerBalanced(ledgerRows.map((row) => row.id));
  });
});
