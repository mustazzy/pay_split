import { afterAll, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getHePaidClient } from "@/lib/hepaid";
import { getHePaidProvider, setHePaidProvider } from "@/lib/hepaid/provider";
import { encryptIdentifier } from "@/lib/crypto/encryption";
import { protectBeneficiaryAccountNumber } from "@/lib/beneficiaries/protection";
import * as schema from "@/lib/db/schema";
import { env } from "@/lib/env";
import { HePaidError } from "@/lib/hepaid/errors";
import {
  ensurePlatformAccounts,
  ensureUserSalaryAccount,
} from "@/lib/ledger/accounts";
import { getAccountBalance } from "@/lib/ledger/balances";
import { postLedgerTransaction } from "@/lib/ledger/posting";
import {
  initiateTransferForAllocation,
  reconcileTransfer,
} from "@/lib/transfers/service";
import {
  getSalaryAccountForUser,
  provisionSalaryAccount,
} from "@/lib/salary-accounts/service";
import { createTestDb } from "./helpers/db";
import { registerVerifiedUser } from "./helpers/auth";

/**
 * Opt-in live smoke test against the real HePaid test sandbox. Run with:
 *   RUN_LIVE_TESTS=1 npx vitest run tests/hepaid-live.test.ts
 *
 * Credentials come from `.env` through the validated env loader and are never
 * logged or asserted verbatim.
 */
const liveEnabled = process.env.RUN_LIVE_TESTS === "1";

const { db, client } = createTestDb();

async function cleanupSalaryAccounts() {
  await db.delete(schema.salaryAccounts);
  await db.delete(schema.kycVerifications);
  await db.delete(schema.userProfiles);
  await db.delete(schema.auditLogs);
}

async function cleanupTransferFixtures(userId?: string) {
  if (!userId) return;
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
            .where(eq(schema.splitExecutions.userId, userId)),
        ),
      );
    await db.delete(schema.transfers).where(eq(schema.transfers.userId, userId));
    const executions = await db
      .select({ id: schema.splitExecutions.id })
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.userId, userId));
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
      .where(eq(schema.splitExecutions.userId, userId));
    await db.delete(schema.splitRules).where(eq(schema.splitRules.userId, userId));
    await db
      .delete(schema.beneficiaries)
      .where(eq(schema.beneficiaries.userId, userId));
    const transactions = await db
      .select({ id: schema.ledgerTransactions.id })
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.userId, userId));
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
      .where(eq(schema.ledgerTransactions.userId, userId));
    await db
      .delete(schema.ledgerAccounts)
      .where(
        and(
          eq(schema.ledgerAccounts.ownerType, "user"),
          eq(schema.ledgerAccounts.ownerId, userId),
        ),
      );
    await db
      .delete(schema.auditLogs)
      .where(eq(schema.auditLogs.entityType, "transfer"));
    await db
      .delete(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, userId));
    await db.delete(schema.users).where(eq(schema.users.id, userId));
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

afterAll(async () => {
  await client.end({ timeout: 5 });
});

describe.skipIf(!liveEnabled)("HePaid sandbox live smoke", () => {
  it("verifies the configured secret key and returns Test product info", async () => {
    const client = getHePaidClient();
    expect(client.isConfigured()).toBe(true);

    const product = await client.getProduct();
    expect(product.mode).toBe("Test");
    expect(product.keyKind).toBe("Secret");
    expect(product.productId.length).toBeGreaterThan(0);
    expect(product.organizationId.length).toBeGreaterThan(0);
    expect(product.productName.length).toBeGreaterThan(0);
    expect(product.organizationName.length).toBeGreaterThan(0);
    expect(JSON.stringify(product)).not.toContain(env.HEPAID_SECRET_KEY);
  });

  it("provisions a real sandbox salary account for an approved test user and repeats idempotently", async () => {
    await cleanupSalaryAccounts();
    setHePaidProvider(null);

    const user = await registerVerifiedUser(db, {
      firstName: "Ada",
      lastName: "Lovelace",
    });
    const now = new Date();
    await db.insert(schema.userProfiles).values({
      userId: user.user.id,
      countryCode: "NG",
      phone: "08012345678",
      phoneE164: "+2348012345678",
      kycStatus: "approved",
      updatedAt: now,
    });
    await db.insert(schema.kycVerifications).values({
      userId: user.user.id,
      provider: "dojah",
      providerReference: `kyc-${crypto.randomUUID()}`,
      idType: "bvn",
      idLast4: "2222",
      encryptedIdentifier: encryptIdentifier("22222222222"),
      status: "approved",
      livenessStatus: "passed",
      submittedAt: now,
      approvedAt: now,
    });

    try {
      const first = await provisionSalaryAccount(user.user.id);
      expect(first.created).toBe(true);

      let account = first.salaryAccount;
      // Sandbox provisioning can return Pending briefly; poll via the same
      // public read path the dashboard uses.
      for (
        let attempt = 0;
        account.status === "pending" && attempt < 10;
        attempt += 1
      ) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const refreshed = await getSalaryAccountForUser(user.user.id, {
          refresh: true,
        });
        if (refreshed) account = refreshed;
      }

      expect(account.status).toBe("active");
      expect(account.currency).toBe("NGN");
      expect(account.accountNumber).toMatch(/^\d{10}$/);
      expect(account.bankName).toBeTruthy();
      expect(account.accountName).toBeTruthy();
      expect(account.provisionedAt).toBeTruthy();

      const repeat = await provisionSalaryAccount(user.user.id);
      expect(repeat.created).toBe(false);
      expect(repeat.salaryAccount.id).toBe(account.id);
      expect(repeat.salaryAccount.accountNumber).toBe(account.accountNumber);
      expect(repeat.salaryAccount.bankName).toBe(account.bankName);

      const [row] = await db
        .select()
        .from(schema.salaryAccounts)
        .where(eq(schema.salaryAccounts.userId, user.user.id));
      expect(row.provider).toBe("hepaid");
      expect(row.providerAccountId).toBeTruthy();
      expect(row.status).toBe("active");
      expect(JSON.stringify(row)).not.toContain("22222222222");

      const provider = getHePaidProvider();
      const credits = await provider.listVirtualAccountTransactions(
        row.providerReference,
        { page: 1, pageSize: 10 },
      );
      expect(credits.page).toBe(1);
      expect(credits.pageSize).toBe(10);
      expect(Array.isArray(credits.items)).toBe(true);
      expect(credits.totalCount).toBeGreaterThanOrEqual(credits.items.length);
    } finally {
      await cleanupSalaryAccounts();
    }
  }, 45_000);

  it("creates a sandbox transfer through the service and reaches Succeeded", async () => {
    setHePaidProvider(null);
    const provider = getHePaidProvider();
    const banks = await provider.listBanks("NGN");
    expect(banks.length).toBeGreaterThan(0);
    expect(banks.some((bank) => bank.code === "058")).toBe(true);

    const recipientReference = `trflive${Date.now()}${crypto
      .randomUUID()
      .replace(/-/g, "")
      .slice(0, 8)}`;
    const recipient = await provider.createVirtualAccount(
      {
        reference: recipientReference,
        customer: {
          email: `${recipientReference}@example.test`,
          name: "Transfer Smoke",
        },
        accountName: "Transfer Smoke",
        currency: "NGN",
        identity: { type: "Bvn", number: "22222222222" },
      },
      `va-${recipientReference}`,
    );

    let resolvedRecipient = recipient;
    for (
      let attempt = 0;
      resolvedRecipient.accounts.length === 0 && attempt < 10;
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      resolvedRecipient = await provider.getVirtualAccount(
        recipientReference,
      );
    }
    const destination =
      resolvedRecipient.accounts.find((account) => account.bankCode === "035") ??
      resolvedRecipient.accounts[0];
    expect(destination).toBeTruthy();

    // Name enquiry is a live provider call. The test sandbox does not always
    // have a resolving gateway for an account, in which case HePaid returns a
    // documented 422 (`invalid_recipient` / `no_gateway_available`). Accept
    // either a successful resolution or that documented sandbox response.
    try {
      const resolvedAccount = await provider.resolveBankAccount({
        bankCode: destination.bankCode,
        accountNumber: destination.accountNumber,
        currency: "NGN",
      });
      expect(resolvedAccount.bankCode).toBe(destination.bankCode);
      expect(resolvedAccount.accountNumber).toBe(destination.accountNumber);
      expect(resolvedAccount.accountName.length).toBeGreaterThan(0);
    } catch (error) {
      expect(error).toBeInstanceOf(HePaidError);
      const hePaidError = error as HePaidError;
      expect(hePaidError.status).toBe(422);
      expect(["invalid_recipient", "no_gateway_available"]).toContain(
        hePaidError.code,
      );
    }

    let userId: string | undefined;
    try {
      const verified = await registerVerifiedUser(db, {
        firstName: "Transfer",
        lastName: "Smoke",
      });
      userId = verified.user.id;
      const now = new Date();
      await db.insert(schema.userProfiles).values({
        userId,
        countryCode: "NG",
        phone: "08012345678",
        phoneE164: "+2348012345678",
        kycStatus: "approved",
        updatedAt: now,
      });

      const platform = await ensurePlatformAccounts();
      const salary = await ensureUserSalaryAccount(userId);
      const salaryReference = `sal:transfer-live:${crypto.randomUUID()}`;
      await postLedgerTransaction({
        reference: salaryReference,
        idempotencyKey: salaryReference,
        type: "salary_received",
        status: "succeeded",
        userId,
        amountMinor: 1_000_000,
        entries: [
          {
            accountId: platform.platform_cash.id,
            direction: "debit",
            amountMinor: 1_000_000,
          },
          {
            accountId: salary.id,
            direction: "credit",
            amountMinor: 1_000_000,
          },
        ],
      });

      const protectedAccount = protectBeneficiaryAccountNumber(
        destination.accountNumber,
      );
      const [beneficiary] = await db
        .insert(schema.beneficiaries)
        .values({
          userId,
          name: "Sandbox recipient",
          category: "personal",
          bankCode: destination.bankCode,
          bankName: destination.bankName,
          accountNumberMasked: protectedAccount.accountNumberMasked,
          accountNumberEncrypted: protectedAccount.accountNumberEncrypted,
          accountName:
            destination.accountName ??
            resolvedRecipient.accountName ??
            "Transfer Smoke",
          narration: "PaySplit sandbox smoke",
          resolvedAt: now,
        })
        .returning();
      const [rule] = await db
        .insert(schema.splitRules)
        .values({
          userId,
          name: "Live smoke rule",
          destinationType: "beneficiary",
          beneficiaryId: beneficiary.id,
          method: "fixed",
          value: 100_000,
          priority: 1,
          status: "active",
          activatedAt: now,
        })
        .returning();
      const executionReference = `split:transfer-live:${crypto.randomUUID()}`;
      const [execution] = await db
        .insert(schema.splitExecutions)
        .values({
          userId,
          trigger: "manual",
          reference: executionReference,
          idempotencyKey: executionReference,
          currency: "NGN",
          sourceAmountMinor: 1_000_000,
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
          idempotencyRef: `alloc:transfer-live:${crypto.randomUUID()}`,
          ruleName: rule.name,
          destinationType: "beneficiary",
          destinationId: beneficiary.id,
          destinationName: beneficiary.name,
          method: "fixed",
          value: 100_000,
          priority: 1,
          requestedMinor: 100_000,
          availableBeforeMinor: 1_000_000,
          allocatedMinor: 100_000,
          status: "pending",
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      const created = await initiateTransferForAllocation(allocation.id);
      expect(created.created).toBe(true);
      expect(created.transfer.providerReference).toBe(
        `trf:${allocation.id}`,
      );
      expect(created.transfer.amountMinor).toBe(100_000);

      const fetched = await provider.getTransfer(
        created.transfer.providerReference,
      );
      expect(fetched.reference).toBe(created.transfer.providerReference);
      expect(fetched.amount).toBe(100_000);
      expect(fetched.currency).toBe("NGN");
      expect(fetched.id.length).toBeGreaterThan(0);

      const listed = await provider.listTransfers({ page: 1, pageSize: 10 });
      expect(listed.page).toBe(1);
      expect(listed.pageSize).toBe(10);
      expect(Array.isArray(listed.items)).toBe(true);
      expect(listed.totalCount).toBeGreaterThanOrEqual(listed.items.length);
      expect(
        listed.items.some(
          (transfer) =>
            transfer.reference === created.transfer.providerReference,
        ),
      ).toBe(true);

      let current = created.transfer;
      for (
        let attempt = 0;
        !["succeeded", "failed", "reversed"].includes(current.status) &&
        attempt < 10;
        attempt += 1
      ) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const reconciled = await reconcileTransfer(current.id);
        current = reconciled.transfer;
      }

      expect(current.status).toBe("succeeded");
      expect(current.failureReason).toBeNull();
      expect(current.completedAt).toBeTruthy();
      expect(current.feeMinor).toBeGreaterThanOrEqual(0);

      const replay = await initiateTransferForAllocation(allocation.id);
      expect(replay).toMatchObject({
        created: false,
        transfer: { id: created.transfer.id, status: "succeeded" },
      });
      const transfers = await db
        .select()
        .from(schema.transfers)
        .where(eq(schema.transfers.userId, userId));
      expect(transfers).toHaveLength(1);

      const [storedAllocation] = await db
        .select()
        .from(schema.splitAllocations)
        .where(eq(schema.splitAllocations.id, allocation.id));
      expect(storedAllocation.status).toBe("succeeded");
      const balance = await getAccountBalance(salary.id);
      expect(balance).toMatchObject({
        postedBalanceMinor: 900_000,
        pendingHoldMinor: 0,
        availableBalanceMinor: 900_000,
      });
    } finally {
      try {
        await getHePaidClient().request(
          `/virtual-accounts/${encodeURIComponent(recipientReference)}/deallocate`,
          {
            method: "POST",
            idempotencyKey: `dealloc-${recipientReference}`,
          },
        );
      } catch {
        // Best-effort cleanup of the sandbox recipient account.
      }
      await cleanupTransferFixtures(userId);
    }
  }, 60_000);

  it("creates a sandbox checkout transaction and verifies it through the provider", async () => {
    setHePaidProvider(null);
    const client = getHePaidClient();
    const provider = getHePaidProvider();
    const reference = `pslive${Date.now()}${crypto
      .randomUUID()
      .replace(/-/g, "")
      .slice(0, 8)}`;
    const created = await client.request<{
      id: string;
      reference: string;
      status: string;
      amount: number;
      currency: string;
    }>("/transactions", {
      method: "POST",
      idempotencyKey: `checkout-${reference}`,
      body: {
        reference,
        amount: 500_000,
        currency: "NGN",
        customer: {
          email: `${reference}@example.test`,
          name: "PaySplit Live",
        },
        description: "PaySplit live smoke",
        callbackUrl: "https://example.test/callback",
      },
    });
    expect(created.reference).toBe(reference);
    expect(created.status).toBe("Pending");
    expect(created.amount).toBe(500_000);

    const verified = await provider.verifyTransaction(
      reference,
      `verify-${reference}`,
    );
    expect(verified.reference).toBe(reference);
    expect(verified.amount).toBe(500_000);
    expect(verified.currency).toBe("NGN");
    expect(["Pending", "Succeeded", "Failed", "Abandoned"]).toContain(
      verified.status,
    );
    expect(JSON.stringify(verified)).not.toContain(env.HEPAID_SECRET_KEY);
  }, 30_000);
});
