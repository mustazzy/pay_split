import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "better-auth/crypto";
import { eq, sql } from "drizzle-orm";
import {
  GET as overviewGET,
} from "@/app/api/v1/admin/overview/route";
import { GET as usersGET } from "@/app/api/v1/admin/users/route";
import {
  GET as userDetailGET,
} from "@/app/api/v1/admin/users/[id]/route";
import {
  GET as destinationsGET,
} from "@/app/api/v1/admin/users/[id]/destinations/route";
import {
  GET as transactionsGET,
} from "@/app/api/v1/admin/transactions/route";
import {
  GET as transactionDetailGET,
} from "@/app/api/v1/admin/transactions/[id]/route";
import {
  GET as payinPreviewGET,
} from "@/app/api/v1/admin/payin/preview/route";
import { POST as payinsPOST } from "@/app/api/v1/admin/payins/route";
import { GET as runsGET } from "@/app/api/v1/admin/runs/route";
import {
  GET as runDetailGET,
} from "@/app/api/v1/admin/runs/[id]/route";
import {
  POST as adminSignInPOST,
} from "@/app/api/v1/admin/auth/sign-in/route";
import * as schema from "@/lib/db/schema";
import { setHePaidProvider } from "@/lib/hepaid/provider";
import { protectBeneficiaryAccountNumber } from "@/lib/beneficiaries/protection";
import { createTestDb } from "./helpers/db";
import {
  apiRequest,
  cookieFrom,
  nextTestIp,
  registerVerifiedUser,
  uniqueEmail,
} from "./helpers/auth";
import { createStubHePaidProvider } from "./stubs/hepaid-provider";

const { db, client } = createTestDb();

const ADMIN_PASSWORD = "AdminPass123!";

afterAll(async () => {
  await client.end({ timeout: 5 });
});

beforeEach(async () => {
  await db.delete(schema.rateLimits);
  await db.delete(schema.auditLogs);
});

afterEach(() => {
  setHePaidProvider(null);
});

async function createAdmin() {
  const email = uniqueEmail("admin");
  const userId = crypto.randomUUID();
  await db.insert(schema.users).values({
    id: userId,
    email,
    firstName: "Ada",
    lastName: "Admin",
    name: "Ada Admin",
    emailVerified: true,
    role: "admin",
  });
  await db.insert(schema.authAccounts).values({
    id: crypto.randomUUID(),
    accountId: userId,
    providerId: "credential",
    userId,
    password: await hashPassword(ADMIN_PASSWORD),
  });
  return { userId, email, password: ADMIN_PASSWORD };
}

async function signInAdmin(email: string, password: string) {
  const response = await adminSignInPOST(
    apiRequest("/api/v1/admin/auth/sign-in", {
      method: "POST",
      body: { email, password },
      headers: { "x-forwarded-for": nextTestIp() },
    }),
  );
  expect(response.status).toBe(200);
  return cookieFrom(response);
}

async function createCustomer(
  options: {
    label?: string;
    kycStatus?: "not_started" | "pending_review" | "approved" | "rejected";
    salaryAccount?: "active" | "pending" | "failed" | null;
    accountNumber?: string;
    withVerification?: boolean;
  } = {},
) {
  const email = uniqueEmail(options.label ?? "customer");
  const userId = crypto.randomUUID();
  await db.insert(schema.users).values({
    id: userId,
    email,
    firstName: "Ada",
    lastName: "Customer",
    name: "Ada Customer",
    emailVerified: true,
    role: "customer",
  });
  await db.insert(schema.userProfiles).values({
    userId,
    countryCode: "NG",
    phone: "08012345678",
    phoneE164: "+2348012345678",
    kycStatus: options.kycStatus ?? "approved",
  });

  let account: typeof schema.salaryAccounts.$inferSelect | null = null;
  if (options.salaryAccount !== null) {
    const [row] = await db
      .insert(schema.salaryAccounts)
      .values({
        userId,
        provider: "hepaid",
        providerAccountId: `va-${crypto.randomUUID()}`,
        providerReference: `salary_${userId}`,
        currency: "NGN",
        bankCode: "035",
        bankName: "Wema Bank",
        accountNumber: options.accountNumber ?? "0012345678",
        accountName: "Ada Customer",
        status: options.salaryAccount ?? "active",
        provisionedAt: new Date(),
      })
      .returning();
    account = row;
  }

  if (options.withVerification) {
    await db.insert(schema.kycVerifications).values({
      userId,
      provider: "stub",
      providerReference: `kyc-${userId}`,
      idType: "bvn",
      idLast4: "1234",
      encryptedIdentifier: "encrypted-not-real",
      status: "approved",
      livenessStatus: "passed",
      submittedAt: new Date(),
      approvedAt: new Date(),
    });
  }

  return { userId, email, account };
}

async function addWalletRule(
  userId: string,
  input: { name: string; valueMinor: number; priority: number },
) {
  const [wallet] = await db
    .insert(schema.wallets)
    .values({ userId, name: input.name, category: "savings" })
    .returning();
  const [rule] = await db
    .insert(schema.splitRules)
    .values({
      userId,
      name: `${input.name} rule`,
      destinationType: "wallet",
      walletId: wallet.id,
      method: "fixed",
      value: input.valueMinor,
      priority: input.priority,
      status: "active",
      activatedAt: new Date(),
    })
    .returning();
  return { wallet, rule };
}

async function addBeneficiaryRule(
  userId: string,
  input: { name: string; basisPoints: number; priority: number },
) {
  const protectedAccount = protectBeneficiaryAccountNumber("0123456789");
  const [beneficiary] = await db
    .insert(schema.beneficiaries)
    .values({
      userId,
      name: input.name,
      category: "family",
      bankCode: "058",
      bankName: "Guaranty Trust Bank",
      accountNumberMasked: protectedAccount.accountNumberMasked,
      accountNumberEncrypted: protectedAccount.accountNumberEncrypted,
      accountName: "ADA OBI",
    })
    .returning();
  const [rule] = await db
    .insert(schema.splitRules)
    .values({
      userId,
      name: `${input.name} rule`,
      destinationType: "beneficiary",
      beneficiaryId: beneficiary.id,
      method: "percentage",
      value: input.basisPoints,
      priority: input.priority,
      status: "active",
      activatedAt: new Date(),
    })
    .returning();
  return { beneficiary, rule };
}

function getOverview(cookie: string) {
  return overviewGET(
    apiRequest("/api/v1/admin/overview", { cookies: cookie }),
  );
}

function getUsers(query: string, cookie: string) {
  return usersGET(
    apiRequest(`/api/v1/admin/users${query}`, { cookies: cookie }),
  );
}

function getUserDetail(userId: string, cookie: string) {
  return userDetailGET(
    apiRequest(`/api/v1/admin/users/${userId}`, { cookies: cookie }),
    { params: Promise.resolve({ id: userId }) },
  );
}

function getDestinations(userId: string, cookie: string) {
  return destinationsGET(
    apiRequest(`/api/v1/admin/users/${userId}/destinations`, {
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: userId }) },
  );
}

function getTransactions(query: string, cookie: string) {
  return transactionsGET(
    apiRequest(`/api/v1/admin/transactions${query}`, { cookies: cookie }),
  );
}

function getTransactionDetail(id: string, cookie: string) {
  return transactionDetailGET(
    apiRequest(`/api/v1/admin/transactions/${id}`, { cookies: cookie }),
    { params: Promise.resolve({ id }) },
  );
}

function getPreview(userId: string, cookie: string, amountMinor?: number) {
  const suffix =
    amountMinor === undefined ? "" : `&amountMinor=${amountMinor}`;
  return payinPreviewGET(
    apiRequest(
      `/api/v1/admin/payin/preview?userId=${userId}${suffix}`,
      { cookies: cookie },
    ),
  );
}

function postPayIn(
  body: unknown,
  cookie?: string,
  headers: Record<string, string> = {},
) {
  return payinsPOST(
    apiRequest("/api/v1/admin/payins", {
      method: "POST",
      body,
      cookies: cookie,
      headers: { "x-forwarded-for": nextTestIp(), ...headers },
    }),
  );
}

function getRuns(query: string, cookie: string) {
  return runsGET(
    apiRequest(`/api/v1/admin/runs${query}`, { cookies: cookie }),
  );
}

function getRunDetail(id: string, cookie: string) {
  return runDetailGET(
    apiRequest(`/api/v1/admin/runs/${id}`, { cookies: cookie }),
    { params: Promise.resolve({ id }) },
  );
}

describe("admin dashboard access control", () => {
  it("rejects unauthenticated and customer sessions on every admin API", async () => {
    const customer = await registerVerifiedUser(db, {
      email: uniqueEmail("customer"),
    });
    const randomId = crypto.randomUUID();
    const checks: Array<(cookie?: string) => Promise<Response>> = [
      (cookie) => getOverview(cookie ?? ""),
      (cookie) => getUsers("", cookie ?? ""),
      (cookie) => getUserDetail(randomId, cookie ?? ""),
      (cookie) => getDestinations(randomId, cookie ?? ""),
      (cookie) => getTransactions("", cookie ?? ""),
      (cookie) => getTransactionDetail(randomId, cookie ?? ""),
      (cookie) => getPreview(randomId, cookie ?? ""),
      (cookie) => postPayIn({ userId: randomId, amountMinor: 1000 }, cookie),
      (cookie) => getRuns("", cookie ?? ""),
      (cookie) => getRunDetail(randomId, cookie ?? ""),
    ];

    for (const check of checks) {
      const anonymous = await check();
      expect(anonymous.status).toBe(401);
      const asCustomer = await check(customer.cookie);
      expect(asCustomer.status).toBe(403);
    }
  });
});

describe("admin overview", () => {
  it("returns totals that match the database", async () => {
    const admin = await createAdmin();
    const cookie = await signInAdmin(admin.email, admin.password);

    await createCustomer({ label: "overview-el", salaryAccount: "active" });

    const response = await getOverview(cookie);
    expect(response.status).toBe(200);
    const { data } = await response.json();

    const [userCounts] = await db
      .select({
        registered: sql<string>`count(*)::text`,
        verified: sql<string>`count(*) filter (where ${schema.userProfiles.kycStatus} = 'approved')::text`,
      })
      .from(schema.users)
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(eq(schema.users.role, "customer"));
    const [salaryCounts] = await db
      .select({
        count: sql<string>`count(*)::text`,
        totalMinor: sql<string>`coalesce(sum(${schema.salaryPayments.amountMinor}), 0)::text`,
      })
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.status, "confirmed"));

    expect(data.totals.registeredUsers).toBe(Number(userCounts.registered));
    expect(data.totals.verifiedUsers).toBe(Number(userCounts.verified));
    expect(data.totals.unverifiedUsers).toBe(
      Number(userCounts.registered) - Number(userCounts.verified),
    );
    expect(data.totals.confirmedSalaryCount).toBe(Number(salaryCounts.count));
    expect(data.totals.confirmedSalaryTotalMinor).toBe(
      Number(salaryCounts.totalMinor),
    );
  });
});

describe("admin user list and detail", () => {
  it("lists users with verification state and pay-in eligibility reasons", async () => {
    const admin = await createAdmin();
    const cookie = await signInAdmin(admin.email, admin.password);

    const eligible = await createCustomer({
      label: "elig-check",
      salaryAccount: "active",
      accountNumber: "0012345678",
    });
    const noAccount = await createCustomer({
      label: "elig-check",
      salaryAccount: null,
    });
    const kycPending = await createCustomer({
      label: "elig-check",
      kycStatus: "pending_review",
      salaryAccount: "active",
    });
    const accountPending = await createCustomer({
      label: "elig-check",
      salaryAccount: "pending",
    });

    const response = await getUsers("?q=elig-check", cookie);
    expect(response.status).toBe(200);
    const { data } = await response.json();
    const users = data.users as Array<{
      id: string;
      eligibility: { eligible: boolean; reasonCode: string | null };
      salaryAccountNumberMasked: string | null;
    }>;
    expect(users).toHaveLength(4);

    const byId = new Map(users.map((user) => [user.id, user]));
    const eligibleRow = byId.get(eligible.userId);
    expect(eligibleRow?.eligibility.eligible).toBe(true);
    expect(eligibleRow?.salaryAccountNumberMasked).not.toBe("0012345678");
    expect(eligibleRow?.salaryAccountNumberMasked).toContain("5678");

    expect(byId.get(noAccount.userId)?.eligibility.reasonCode).toBe(
      "NO_SALARY_ACCOUNT",
    );
    expect(byId.get(kycPending.userId)?.eligibility.reasonCode).toBe(
      "KYC_NOT_APPROVED",
    );
    expect(byId.get(accountPending.userId)?.eligibility.reasonCode).toBe(
      "SALARY_ACCOUNT_NOT_ACTIVE",
    );

    const eligibleOnly = await (await getUsers("?q=elig-check&eligibility=eligible", cookie)).json();
    expect(eligibleOnly.data.users).toHaveLength(1);
    expect(eligibleOnly.data.users[0].id).toBe(eligible.userId);

    const ineligibleOnly = await (await getUsers("?q=elig-check&eligibility=ineligible", cookie)).json();
    expect(ineligibleOnly.data.users).toHaveLength(3);
  });

  it("returns user detail with profile, verification, salary account, destinations, transactions and executions", async () => {
    const admin = await createAdmin();
    const cookie = await signInAdmin(admin.email, admin.password);
    const customer = await createCustomer({
      label: "detail-check",
      salaryAccount: "active",
      withVerification: true,
    });
    await addWalletRule(customer.userId, {
      name: "Rent",
      valueMinor: 100_000,
      priority: 1,
    });

    const payInResponse = await postPayIn(
      { userId: customer.userId, amountMinor: 500_000 },
      cookie,
      { "idempotency-key": crypto.randomUUID() },
    );
    expect(payInResponse.status).toBe(201);

    const response = await getUserDetail(customer.userId, cookie);
    expect(response.status).toBe(200);
    const { data } = await response.json();

    expect(data.user.id).toBe(customer.userId);
    expect(data.profile.kycStatus).toBe("approved");
    expect(data.verification).toMatchObject({
      idType: "bvn",
      idLast4: "1234",
      status: "approved",
    });
    expect(data.salaryAccount.accountNumberMasked).not.toBe("0012345678");
    expect(data.eligibility.eligible).toBe(true);
    expect(data.destinations).toHaveLength(1);
    expect(data.destinations[0].rule).toBeTruthy();
    expect(data.destinations[0].rule.outcomes).toHaveLength(1);
    expect(data.salaryTransactions).toHaveLength(1);
    expect(data.recentExecutions).toHaveLength(1);
    expect(data.recentTransactions.length).toBeGreaterThan(0);
  });

  it("returns 404 for an unknown user", async () => {
    const admin = await createAdmin();
    const cookie = await signInAdmin(admin.email, admin.password);

    const missing = await getUserDetail(crypto.randomUUID(), cookie);
    expect(missing.status).toBe(404);

    const unknownStringId = await userDetailGET(
      apiRequest("/api/v1/admin/users/not-a-real-user", {
        cookies: cookie,
      }),
      { params: Promise.resolve({ id: "not-a-real-user" }) },
    );
    expect(unknownStringId.status).toBe(404);
  });
});

describe("admin salary pay-in", () => {
  it("blocks ineligible users and explains why", async () => {
    const admin = await createAdmin();
    const cookie = await signInAdmin(admin.email, admin.password);
    const noAccount = await createCustomer({
      label: "payin-blocked",
      salaryAccount: null,
    });
    const kycPending = await createCustomer({
      label: "payin-blocked",
      kycStatus: "pending_review",
      salaryAccount: "active",
    });

    for (const customer of [noAccount, kycPending]) {
      const response = await postPayIn(
        { userId: customer.userId, amountMinor: 500_000 },
        cookie,
      );
      expect(response.status).toBe(409);
      const body = await response.json();
      expect(body.error.code).toBe("ADMIN_PAYIN_INELIGIBLE");
      expect(body.error.message).toMatch(/salary account|KYC/i);
    }

    const preview = await getPreview(kycPending.userId, cookie);
    const previewBody = await preview.json();
    expect(previewBody.data.eligibility.eligible).toBe(false);
    expect(previewBody.data.eligibility.reasonCode).toBe("KYC_NOT_APPROVED");
    expect(previewBody.data.ready).toBe(false);
  });

  it("runs the same split engine, records the run, and exposes the result", async () => {
    const admin = await createAdmin();
    const cookie = await signInAdmin(admin.email, admin.password);
    const customer = await createCustomer({
      label: "payin-ok",
      salaryAccount: "active",
    });
    await addWalletRule(customer.userId, {
      name: "Rent",
      valueMinor: 1_000_000,
      priority: 1,
    });
    await addWalletRule(customer.userId, {
      name: "Savings",
      valueMinor: 500_000,
      priority: 2,
    });

    const preview = await getPreview(customer.userId, cookie, 2_000_000);
    expect(preview.status).toBe(200);
    const previewBody = await preview.json();
    expect(previewBody.data.ready).toBe(true);
    expect(previewBody.data.activeRules).toHaveLength(2);
    expect(previewBody.data.totals.allocatedMinor).toBe(1_500_000);
    expect(previewBody.data.totals.remainderMinor).toBe(500_000);

    const idempotencyKey = crypto.randomUUID();
    const response = await postPayIn(
      { userId: customer.userId, amountMinor: 2_000_000 },
      cookie,
      { "idempotency-key": idempotencyKey },
    );
    expect(response.status).toBe(201);
    const { data } = await response.json();
    expect(data.created).toBe(true);
    expect(data.run).toMatchObject({
      userId: customer.userId,
      adminUserId: admin.userId,
      amountMinor: 2_000_000,
      submittedAmountMinor: 2_000_000,
      confirmedAmountMinor: 2_000_000,
      status: "completed",
      isTest: true,
    });
    expect(data.run.providerReference.startsWith("payin:")).toBe(true);
    expect(data.run.salaryPaymentId).toBeTruthy();
    expect(data.run.splitExecutionId).toBeTruthy();
    expect(data.run.splitExecution.trigger).toBe("admin");
    expect(data.run.splitExecution.allocations).toHaveLength(2);
    expect(
      data.run.splitExecution.allocations.map(
        (allocation: { allocatedMinor: number; status: string }) => [
          allocation.allocatedMinor,
          allocation.status,
        ],
      ),
    ).toEqual([
      [1_000_000, "succeeded"],
      [500_000, "succeeded"],
    ]);
    expect(data.run.splitExecution.remainderMinor).toBe(500_000);

    const ledger = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.userId, customer.userId));
    expect(ledger.some((row) => row.type === "salary_received")).toBe(true);

    const audits = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.action, "admin.payin_created"));
    expect(audits).toHaveLength(1);
    expect(audits[0].actorType).toBe("admin");
    expect(audits[0].actorId).toBe(admin.userId);

    const replay = await postPayIn(
      { userId: customer.userId, amountMinor: 2_000_000 },
      cookie,
      { "idempotency-key": idempotencyKey },
    );
    expect(replay.status).toBe(200);
    const replayBody = await replay.json();
    expect(replayBody.data.created).toBe(false);
    expect(replayBody.data.run.id).toBe(data.run.id);

    const payments = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, customer.userId));
    expect(payments).toHaveLength(1);

    const runs = await getRuns(
      `?q=${encodeURIComponent(customer.email)}`,
      cookie,
    );
    expect(runs.status).toBe(200);
    const runsBody = await runs.json();
    expect(runsBody.data.runs).toHaveLength(1);
    expect(runsBody.data.runs[0].id).toBe(data.run.id);

    const detail = await getRunDetail(data.run.id, cookie);
    expect(detail.status).toBe(200);
    const detailBody = await detail.json();
    expect(detailBody.data.splitExecution.allocations).toHaveLength(2);
    expect(detailBody.data.salaryPayment.id).toBe(data.run.salaryPaymentId);
  });

  it("skips rules with insufficient funds and records the remainder", async () => {
    const admin = await createAdmin();
    const cookie = await signInAdmin(admin.email, admin.password);
    const customer = await createCustomer({
      label: "payin-skip",
      salaryAccount: "active",
    });
    await addWalletRule(customer.userId, {
      name: "First",
      valueMinor: 100_000,
      priority: 1,
    });
    await addWalletRule(customer.userId, {
      name: "Second",
      valueMinor: 400_000,
      priority: 2,
    });

    const response = await postPayIn(
      { userId: customer.userId, amountMinor: 300_000 },
      cookie,
    );
    expect(response.status).toBe(201);
    const { data } = await response.json();
    const allocations = data.run.splitExecution.allocations as Array<{
      ruleName: string;
      allocatedMinor: number;
      status: string;
      skipReason: string | null;
    }>;
    expect(allocations[0]).toMatchObject({
      ruleName: "First rule",
      allocatedMinor: 100_000,
      status: "succeeded",
    });
    expect(allocations[1]).toMatchObject({
      ruleName: "Second rule",
      allocatedMinor: 0,
      status: "skipped",
      skipReason: "insufficient_funds",
    });
    expect(data.run.splitExecution.remainderMinor).toBe(200_000);
    expect(data.run.splitExecution.status).toBe("partially_completed");
  });

  it("allocates to a beneficiary rule through the provider and keeps the run traceable", async () => {
    const admin = await createAdmin();
    const cookie = await signInAdmin(admin.email, admin.password);
    const customer = await createCustomer({
      label: "payin-beneficiary",
      salaryAccount: "active",
    });
    await addBeneficiaryRule(customer.userId, {
      name: "Mum",
      basisPoints: 2_500,
      priority: 1,
    });
    const stub = createStubHePaidProvider();
    setHePaidProvider(stub.provider);

    const response = await postPayIn(
      { userId: customer.userId, amountMinor: 1_000_000 },
      cookie,
    );
    expect(response.status).toBe(201);
    const { data } = await response.json();
    expect(data.run.splitExecution.allocations[0]).toMatchObject({
      destinationType: "beneficiary",
      destinationName: "Mum",
      requestedMinor: 250_000,
      allocatedMinor: 250_000,
    });
    expect(stub.calls.createTransfer).toHaveLength(1);
    expect(stub.calls.createTransfer[0].input.amount).toBe(250_000);
  });

  it("requires a positive integer amount and an existing user", async () => {
    const admin = await createAdmin();
    const cookie = await signInAdmin(admin.email, admin.password);

    const badAmount = await postPayIn(
      { userId: crypto.randomUUID(), amountMinor: 0 },
      cookie,
    );
    expect(badAmount.status).toBe(400);
    expect((await badAmount.json()).error.fields.amountMinor).toBeTruthy();

    const badUser = await postPayIn(
      { userId: "not-a-real-user", amountMinor: 1000 },
      cookie,
    );
    expect(badUser.status).toBe(404);

    const missing = await postPayIn(
      { userId: crypto.randomUUID(), amountMinor: 1000 },
      cookie,
    );
    expect(missing.status).toBe(404);
  });
});

describe("admin transactions and destination history", () => {
  it("lists and filters salary transactions, and detail keeps history after user edits", async () => {
    const admin = await createAdmin();
    const cookie = await signInAdmin(admin.email, admin.password);
    const customer = await createCustomer({
      label: "txn-check",
      salaryAccount: "active",
    });
    const { wallet, rule } = await addWalletRule(customer.userId, {
      name: "Rent",
      valueMinor: 100_000,
      priority: 1,
    });

    const payInResponse = await postPayIn(
      { userId: customer.userId, amountMinor: 500_000 },
      cookie,
    );
    const { data: payIn } = await payInResponse.json();
    const paymentId = payIn.run.salaryPaymentId as string;

    const list = await getTransactions(
      `?q=${encodeURIComponent(customer.email)}`,
      cookie,
    );
    expect(list.status).toBe(200);
    const listBody = await list.json();
    expect(listBody.data.transactions).toHaveLength(1);
    expect(listBody.data.transactions[0].id).toBe(paymentId);

    const confirmed = await getTransactions(
      `?q=${encodeURIComponent(customer.email)}&status=confirmed`,
      cookie,
    );
    expect((await confirmed.json()).data.transactions).toHaveLength(1);

    const pending = await getTransactions(
      `?q=${encodeURIComponent(customer.email)}&status=pending`,
      cookie,
    );
    expect((await pending.json()).data.transactions).toHaveLength(0);

    const detail = await getTransactionDetail(paymentId, cookie);
    expect(detail.status).toBe(200);
    const detailBody = await detail.json();
    expect(detailBody.data.providerReference).toBe(
      payIn.run.providerReference,
    );
    expect(detailBody.data.providerTransactionId).toBeTruthy();
    expect(detailBody.data.adminRunIds).toContain(payIn.run.id);
    expect(detailBody.data.splitExecution.allocations).toHaveLength(1);

    await db
      .update(schema.splitRules)
      .set({ deletedAt: new Date() })
      .where(eq(schema.splitRules.id, rule.id));
    await db
      .update(schema.wallets)
      .set({ deletedAt: new Date() })
      .where(eq(schema.wallets.id, wallet.id));

    const afterEdit = await getTransactionDetail(paymentId, cookie);
    const afterEditBody = await afterEdit.json();
    expect(afterEditBody.data.splitExecution.allocations[0]).toMatchObject({
      ruleName: "Rent rule",
      destinationName: "Rent",
      allocatedMinor: 100_000,
      status: "succeeded",
    });

    const destinations = await getDestinations(customer.userId, cookie);
    const destinationsBody = await destinations.json();
    expect(destinationsBody.data.destinations).toHaveLength(1);
    expect(destinationsBody.data.destinations[0].deletedAt).toBeTruthy();
    expect(destinationsBody.data.destinations[0].rule.deletedAt).toBeTruthy();
    expect(destinationsBody.data.destinations[0].rule.outcomes).toHaveLength(1);
  });

  it("returns filtered lists and not-found states", async () => {
    const admin = await createAdmin();
    const cookie = await signInAdmin(admin.email, admin.password);

    const missing = await getTransactionDetail(crypto.randomUUID(), cookie);
    expect(missing.status).toBe(404);

    const invalidStatus = await getTransactions("?status=nope", cookie);
    expect(invalidStatus.status).toBe(400);

    const missingRun = await getRunDetail(crypto.randomUUID(), cookie);
    expect(missingRun.status).toBe(404);
  });
});
