import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { PATCH as profilePATCH } from "@/app/api/v1/profile/route";
import { POST as kycStartPOST } from "@/app/api/v1/kyc/start/route";
import { POST as kycCodePOST } from "@/app/api/v1/kyc/[id]/code/route";
import { POST as kycLivenessPOST } from "@/app/api/v1/kyc/[id]/liveness/route";
import { protectBeneficiaryAccountNumber } from "@/lib/beneficiaries/protection";
import * as schema from "@/lib/db/schema";
import { formatMinorUnits } from "@/lib/format/money";
import { STUB_OTP_CODE } from "@/lib/kyc/stub";
import { setMailSender } from "@/lib/mailer";
import { notifyKycResult } from "@/lib/notifications/service";
import { recordSalaryCredit } from "@/lib/salary-payments/service";
import { createStubHePaidProvider, pendingTransferDto } from "./stubs/hepaid-provider";
import { apiRequest, registerVerifiedUser } from "./helpers/auth";
import { createTestDb } from "./helpers/db";
import { captureMail, restoreMailSender } from "./helpers/mail";

const { db, client } = createTestDb();
const createdUserIds: string[] = [];
const BVN = "22222222222";
const SELFIE = Buffer.from("selfie-image-ok-1234").toString("base64");
const SENDER_ACCOUNT = "0123456789";
const SENDER_ACCOUNT_MASKED = "••••••6789";

type KycStatus = (typeof schema.userProfiles.$inferSelect)["kycStatus"];

interface PreferenceOverrides {
  notifySalaryReceived?: boolean;
  notifySplitSummary?: boolean;
  notifyReceipts?: boolean;
}

async function createUser(
  options: { prefs?: PreferenceOverrides; kycStatus?: KycStatus } = {},
) {
  const userId = randomUUID();
  const email = `notifications-${userId}@example.test`;
  const now = new Date();
  const [user] = await db
    .insert(schema.users)
    .values({
      id: userId,
      email,
      firstName: "Notify",
      lastName: "Tester",
      name: "Notify Tester",
      emailVerified: true,
    })
    .returning();
  createdUserIds.push(userId);
  await db.insert(schema.userProfiles).values({
    userId,
    countryCode: "NG",
    phone: "08012345678",
    phoneE164: "+2348012345678",
    kycStatus: options.kycStatus ?? "approved",
    notifySalaryReceived: options.prefs?.notifySalaryReceived ?? true,
    notifySplitSummary: options.prefs?.notifySplitSummary ?? true,
    notifyReceipts: options.prefs?.notifyReceipts ?? true,
    updatedAt: now,
  });
  return { id: userId, email };
}

async function createSalaryAccount(userId: string) {
  const now = new Date();
  const [account] = await db
    .insert(schema.salaryAccounts)
    .values({
      userId,
      provider: "hepaid",
      providerAccountId: `va-${randomUUID()}`,
      providerReference: `salary_${userId}`,
      currency: "NGN",
      bankCode: "035",
      bankName: "Wema Bank",
      accountNumber: "0012345678",
      accountName: "Notify Tester",
      status: "active",
      provisionedAt: now,
    })
    .returning();
  return account;
}

function makeSalaryTransaction(
  account: typeof schema.salaryAccounts.$inferSelect,
  amountMinor: number,
) {
  const now = new Date().toISOString();
  return {
    id: `txn-${randomUUID()}`,
    reference: `va-${randomUUID()}`,
    mode: "Test" as const,
    status: "Succeeded" as const,
    amount: amountMinor,
    currency: "NGN",
    amountPaid: amountMinor,
    amountRefunded: 0,
    fee: 0,
    feeBearer: "Organization" as const,
    amountDue: amountMinor,
    paidAt: now,
    failureReason: null,
    source: "VirtualAccount" as const,
    virtualAccountId: account.providerAccountId,
    walletId: null,
    sender: {
      accountName: "BOLA ADE",
      accountNumber: SENDER_ACCOUNT,
      bankCode: "057",
      sessionId: "session-1",
    },
    createdAt: now,
  };
}

async function addWalletRule(userId: string, amountMinor: number) {
  const now = new Date();
  const [wallet] = await db
    .insert(schema.wallets)
    .values({ userId, name: "Rent savings", category: "rent" })
    .returning();
  const [rule] = await db
    .insert(schema.splitRules)
    .values({
      userId,
      name: "Rent rule",
      destinationType: "wallet",
      walletId: wallet.id,
      method: "fixed",
      value: amountMinor,
      priority: 1,
      status: "active",
      activatedAt: now,
    })
    .returning();
  return { wallet, rule };
}

async function addBeneficiaryRule(userId: string, amountMinor: number) {
  const now = new Date();
  const protectedAccount = protectBeneficiaryAccountNumber(SENDER_ACCOUNT);
  const [beneficiary] = await db
    .insert(schema.beneficiaries)
    .values({
      userId,
      name: "Landlord",
      category: "rent",
      bankCode: "058",
      bankName: "Guaranty Trust Bank",
      accountNumberMasked: protectedAccount.accountNumberMasked,
      accountNumberEncrypted: protectedAccount.accountNumberEncrypted,
      accountName: "ADA OBI",
      narration: "Rent payment",
      resolvedAt: now,
    })
    .returning();
  const [rule] = await db
    .insert(schema.splitRules)
    .values({
      userId,
      name: "Landlord rule",
      destinationType: "beneficiary",
      beneficiaryId: beneficiary.id,
      method: "fixed",
      value: amountMinor,
      priority: 1,
      status: "active",
      activatedAt: now,
    })
    .returning();
  return { beneficiary, rule };
}

async function cleanupFixtures() {
  await db.delete(schema.jobs);
  await db.delete(schema.webhookEvents);
  if (createdUserIds.length === 0) return;
  const ids = [...createdUserIds];

  await db
    .delete(schema.notifications)
    .where(inArray(schema.notifications.userId, ids));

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
    sql`ALTER TABLE "wallets" DISABLE TRIGGER "wallets_no_hard_delete"`,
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
            .where(inArray(schema.splitExecutions.userId, ids)),
        ),
      );
    await db
      .delete(schema.transfers)
      .where(inArray(schema.transfers.userId, ids));

    const executions = await db
      .select({ id: schema.splitExecutions.id })
      .from(schema.splitExecutions)
      .where(inArray(schema.splitExecutions.userId, ids));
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
      .where(inArray(schema.splitExecutions.userId, ids));
    await db
      .delete(schema.splitRules)
      .where(inArray(schema.splitRules.userId, ids));
    await db
      .delete(schema.beneficiaries)
      .where(inArray(schema.beneficiaries.userId, ids));
    await db.delete(schema.wallets).where(inArray(schema.wallets.userId, ids));

    const transactions = await db
      .select({ id: schema.ledgerTransactions.id })
      .from(schema.ledgerTransactions)
      .where(inArray(schema.ledgerTransactions.userId, ids));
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
      .where(inArray(schema.ledgerTransactions.userId, ids));
    await db
      .delete(schema.salaryPayments)
      .where(inArray(schema.salaryPayments.userId, ids));
    await db
      .delete(schema.salaryAccounts)
      .where(inArray(schema.salaryAccounts.userId, ids));
    await db
      .delete(schema.kycVerifications)
      .where(inArray(schema.kycVerifications.userId, ids));
    await db
      .delete(schema.ledgerAccounts)
      .where(
        and(
          eq(schema.ledgerAccounts.ownerType, "user"),
          inArray(schema.ledgerAccounts.ownerId, ids),
        ),
      );
    await db
      .delete(schema.userProfiles)
      .where(inArray(schema.userProfiles.userId, ids));
    await db.delete(schema.users).where(inArray(schema.users.id, ids));
  } finally {
    await db.execute(
      sql`ALTER TABLE "transfers" ENABLE TRIGGER "transfers_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "beneficiaries" ENABLE TRIGGER "beneficiaries_no_hard_delete"`,
    );
    await db.execute(
      sql`ALTER TABLE "wallets" ENABLE TRIGGER "wallets_no_hard_delete"`,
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

beforeEach(async () => {
  await db.delete(schema.jobs);
  await db.delete(schema.webhookEvents);
});

afterEach(async () => {
  restoreMailSender();
  await cleanupFixtures();
  createdUserIds.length = 0;
});

afterAll(async () => {
  await cleanupFixtures();
  await client.end({ timeout: 5 });
});

describe("transactional notifications", () => {
  it("sends one salary-received email per confirmed salary credit and respects the preference", async () => {
    const user = await createUser();
    const account = await createSalaryAccount(user.id);
    const mails = captureMail();

    const transaction = makeSalaryTransaction(account, 2_300_000);
    const first = await recordSalaryCredit({ transaction, salaryAccount: account });
    expect(first.status).toBe("confirmed");
    expect(first.salaryPaymentId).toBeTruthy();
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe(user.email);
    expect(mails[0].subject).toContain("Salary received");
    expect(mails[0].text).toContain(formatMinorUnits(2_300_000));
    expect(`${mails[0].text}\n${mails[0].html}`).not.toContain(SENDER_ACCOUNT);
    expect(`${mails[0].text}\n${mails[0].html}`).not.toContain(BVN);

    const [row] = await db
      .select()
      .from(schema.notifications)
      .where(
        eq(schema.notifications.eventKey, `salary_received:${first.salaryPaymentId}`),
      );
    expect(row).toMatchObject({
      userId: user.id,
      type: "salary_received",
      channel: "email",
      recipient: user.email,
      status: "sent",
    });
    expect(row.sentAt).toBeTruthy();
    expect(row.providerMessageId).toBeTruthy();

    // Replaying the same provider credit never sends a second email.
    const replay = await recordSalaryCredit({
      transaction: { ...transaction, id: transaction.id },
      salaryAccount: account,
    });
    expect(replay.salaryPaymentId).toBe(first.salaryPaymentId);
    expect(mails).toHaveLength(1);

    // A new event id with the same provider transaction and reference is still
    // the same salary payment and therefore the same notification event.
    const replayByReference = await recordSalaryCredit({
      transaction: { ...transaction, reference: transaction.reference },
      salaryAccount: account,
    });
    expect(replayByReference.salaryPaymentId).toBe(first.salaryPaymentId);
    expect(mails).toHaveLength(1);

    // Preference off: no email, notification recorded as skipped.
    const muted = await createUser({
      prefs: { notifySalaryReceived: false },
    });
    const mutedAccount = await createSalaryAccount(muted.id);
    const mutedTx = makeSalaryTransaction(mutedAccount, 1_500_000);
    const mutedResult = await recordSalaryCredit({
      transaction: mutedTx,
      salaryAccount: mutedAccount,
    });
    expect(mutedResult.status).toBe("confirmed");
    expect(mails).toHaveLength(1);
    const [skipped] = await db
      .select()
      .from(schema.notifications)
      .where(
        eq(
          schema.notifications.eventKey,
          `salary_received:${mutedResult.salaryPaymentId}`,
        ),
      );
    expect(skipped).toMatchObject({
      status: "skipped",
      error: "preference_disabled",
    });
  });

  it("sends one split summary after an automatic split and respects the preference", async () => {
    const user = await createUser();
    const account = await createSalaryAccount(user.id);
    await addWalletRule(user.id, 500_000);
    const mails = captureMail();

    const result = await recordSalaryCredit({
      transaction: makeSalaryTransaction(account, 2_300_000),
      salaryAccount: account,
    });
    expect(result.status).toBe("confirmed");
    expect(result.splitExecutionId).toBeTruthy();
    expect(mails).toHaveLength(2);
    expect(mails.some((mail) => mail.subject.includes("Salary received"))).toBe(
      true,
    );
    const summaryMail = mails.find((mail) =>
      mail.subject.includes("split summary"),
    );
    expect(summaryMail).toBeTruthy();
    expect(summaryMail!.text).toContain(formatMinorUnits(2_300_000));
    expect(summaryMail!.text).toContain(formatMinorUnits(500_000));
    const summaryRows = await db
      .select()
      .from(schema.notifications)
      .where(
        eq(
          schema.notifications.eventKey,
          `split_summary:${result.splitExecutionId}`,
        ),
      );
    expect(summaryRows).toHaveLength(1);
    expect(summaryRows[0]).toMatchObject({
      type: "split_summary",
      status: "sent",
      userId: user.id,
    });
    expect(mails[1].text).not.toContain(SENDER_ACCOUNT);

    // Preference off: salary email still sends, split summary is skipped.
    const muted = await createUser({
      prefs: { notifySplitSummary: false },
    });
    const mutedAccount = await createSalaryAccount(muted.id);
    await addWalletRule(muted.id, 300_000);
    const before = mails.length;
    const mutedResult = await recordSalaryCredit({
      transaction: makeSalaryTransaction(mutedAccount, 1_000_000),
      salaryAccount: mutedAccount,
    });
    expect(mails).toHaveLength(before + 1);
    expect(mails.at(-1)!.subject).toContain("Salary received");
    const [skippedSummary] = await db
      .select()
      .from(schema.notifications)
      .where(
        eq(
          schema.notifications.eventKey,
          `split_summary:${mutedResult.splitExecutionId}`,
        ),
      );
    expect(skippedSummary).toMatchObject({
      status: "skipped",
      error: "preference_disabled",
    });
  });

  it("sends a receipt on successful disbursement and always sends failed-transfer alerts", async () => {
    const user = await createUser({
      prefs: { notifySplitSummary: false, notifyReceipts: true },
    });
    const account = await createSalaryAccount(user.id);
    await addBeneficiaryRule(user.id, 700_000);
    const mails = captureMail();

    const stub = createStubHePaidProvider({
      createTransfer: async (input) =>
        pendingTransferDto(input, {
          status: "Succeeded",
          completedAt: new Date().toISOString(),
        }),
    });
    const success = await recordSalaryCredit({
      transaction: makeSalaryTransaction(account, 2_300_000),
      salaryAccount: account,
      provider: stub.provider,
    });
    expect(success.splitExecutionId).toBeTruthy();
    expect(mails).toHaveLength(2);
    const receipt = mails.find((mail) => mail.subject.startsWith("Receipt:"));
    expect(receipt).toBeTruthy();
    expect(receipt!.text).toContain(formatMinorUnits(700_000));
    expect(receipt!.text).toContain("••••••6789");
    expect(`${receipt!.text}\n${receipt!.html}`).not.toContain(SENDER_ACCOUNT);
    const [receiptRow] = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.userId, user.id),
          eq(schema.notifications.type, "transfer_receipt"),
        ),
      );
    expect(receiptRow).toMatchObject({ status: "sent" });

    // All optional preferences off: a failed transfer still produces a service
    // alert because it is a mandatory notice about money movement.
    const muted = await createUser({
      prefs: {
        notifySalaryReceived: false,
        notifySplitSummary: false,
        notifyReceipts: false,
      },
    });
    const mutedAccount = await createSalaryAccount(muted.id);
    await addBeneficiaryRule(muted.id, 400_000);
    const failingStub = createStubHePaidProvider({
      createTransfer: async (input) =>
        pendingTransferDto(input, {
          status: "Failed",
          failureReason: "recipient_account_invalid",
        }),
    });
    const before = mails.length;
    const failed = await recordSalaryCredit({
      transaction: makeSalaryTransaction(mutedAccount, 1_000_000),
      salaryAccount: mutedAccount,
      provider: failingStub.provider,
    });
    expect(failed.splitExecutionId).toBeTruthy();
    expect(mails).toHaveLength(before + 1);
    const alert = mails.at(-1)!;
    expect(alert.to).toBe(muted.email);
    expect(alert.subject).toContain("Transfer failed");
    expect(alert.text).toContain(formatMinorUnits(400_000));
    expect(`${alert.text}\n${alert.html}`).not.toContain(SENDER_ACCOUNT);
    const [alertRow] = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.userId, muted.id),
          eq(schema.notifications.type, "transfer_failed"),
        ),
      );
    expect(alertRow).toMatchObject({ status: "sent" });
  });

  it("sends verification results as mandatory notices without sensitive identifiers", async () => {
    const verified = await registerVerifiedUser(db);
    createdUserIds.push(verified.user.id);
    const profileRes = await profilePATCH(
      apiRequest("/api/v1/profile", {
        method: "PATCH",
        body: { countryCode: "NG", phone: "08012345678" },
        cookies: verified.cookie,
      }),
    );
    expect(profileRes.status).toBe(200);

    const startRes = await kycStartPOST(
      apiRequest("/api/v1/kyc/start", {
        method: "POST",
        body: { idType: "bvn", identifier: BVN },
        cookies: verified.cookie,
      }),
    );
    expect(startRes.status).toBe(201);
    const verificationId = (await startRes.json()).data.verification.id as string;
    const codeRes = await kycCodePOST(
      apiRequest(`/api/v1/kyc/${verificationId}/code`, {
        method: "POST",
        body: { code: STUB_OTP_CODE },
        cookies: verified.cookie,
      }),
      { params: Promise.resolve({ id: verificationId }) },
    );
    expect(codeRes.status).toBe(200);

    // Turn off all optional preferences: verification results are mandatory.
    await db
      .update(schema.userProfiles)
      .set({
        notifySalaryReceived: false,
        notifySplitSummary: false,
        notifyReceipts: false,
      })
      .where(eq(schema.userProfiles.userId, verified.user.id));

    const mails = captureMail();
    const livenessRes = await kycLivenessPOST(
      apiRequest(`/api/v1/kyc/${verificationId}/liveness`, {
        method: "POST",
        body: { image: SELFIE },
        cookies: verified.cookie,
      }),
      { params: Promise.resolve({ id: verificationId }) },
    );
    expect(livenessRes.status).toBe(200);
    const livenessBody = await livenessRes.json();
    expect(livenessBody.data.verification.status).toBe("approved");
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe(verified.email);
    expect(mails[0].subject).toContain("identity verification was approved");
    expect(`${mails[0].text}\n${mails[0].html}`).not.toContain(BVN);
    const [row] = await db
      .select()
      .from(schema.notifications)
      .where(
        eq(schema.notifications.eventKey, `kyc_result:${verificationId}:approved`),
      );
    expect(row).toMatchObject({
      userId: verified.user.id,
      type: "kyc_result",
      status: "sent",
    });

    // Replaying the same result event deduplicates.
    const duplicate = await notifyKycResult({
      userId: verified.user.id,
      verificationId,
      status: "approved",
    });
    expect(duplicate?.status).toBe("duplicate");
    expect(mails).toHaveLength(1);

    // Rejections also send a result email and contain no sensitive data.
    const rejected = await notifyKycResult({
      userId: verified.user.id,
      verificationId: `${verificationId}-rejected`,
      status: "rejected",
    });
    expect(rejected?.status).toBe("sent");
    expect(mails).toHaveLength(2);
    expect(mails[1].subject).toContain("not approved");
    expect(`${mails[1].text}\n${mails[1].html}`).not.toContain(BVN);
  });

  it("records mail failures without failing the financial operation or leaking secrets", async () => {
    const user = await createUser();
    const account = await createSalaryAccount(user.id);
    setMailSender(async () => {
      throw new Error(`SMTP unavailable for account ${SENDER_ACCOUNT}`);
    });

    const result = await recordSalaryCredit({
      transaction: makeSalaryTransaction(account, 2_300_000),
      salaryAccount: account,
    });
    expect(result.outcome).toBe("processed");
    expect(result.status).toBe("confirmed");
    const [row] = await db
      .select()
      .from(schema.notifications)
      .where(
        eq(schema.notifications.eventKey, `salary_received:${result.salaryPaymentId}`),
      );
    expect(row.status).toBe("failed");
    expect(row.error).toContain(SENDER_ACCOUNT_MASKED);
    expect(row.error).not.toContain(SENDER_ACCOUNT);
    expect(row.sentAt).toBeNull();
  });
});
