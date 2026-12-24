import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  GET as salaryAccountGET,
  POST as salaryAccountPOST,
} from "@/app/api/v1/salary-account/route";
import { encryptIdentifier } from "@/lib/crypto/encryption";
import * as schema from "@/lib/db/schema";
import { HePaidError } from "@/lib/hepaid/errors";
import {
  setHePaidProvider,
  type HePaidProvider,
} from "@/lib/hepaid/provider";
import type {
  HePaidCreateVirtualAccountInput,
  HePaidVirtualAccount,
} from "@/lib/hepaid/virtual-accounts";
import { createTestDb } from "./helpers/db";
import {
  apiRequest,
  registerVerifiedUser,
  type VerifiedUser,
} from "./helpers/auth";

const { db, client } = createTestDb();

const BVN = "22222222222";
const NIN = "70123456789";

function getSalaryAccount(cookie?: string, query = "") {
  return salaryAccountGET(
    apiRequest(`/api/v1/salary-account${query}`, { cookies: cookie }),
  );
}

function provisionSalaryAccount(cookie?: string) {
  return salaryAccountPOST(
    apiRequest("/api/v1/salary-account", {
      method: "POST",
      cookies: cookie,
    }),
  );
}

function activeDto(
  input: HePaidCreateVirtualAccountInput,
  overrides: Partial<HePaidVirtualAccount> = {},
): HePaidVirtualAccount {
  const accountName =
    input.accountName ?? input.customer.name ?? "PaySplit user";
  return {
    id: crypto.randomUUID(),
    reference: input.reference,
    mode: "Test",
    status: "Active",
    currency: "NGN",
    accountName,
    accounts: [
      {
        bankCode: "50515",
        bankName: "Moniepoint Microfinance Bank",
        accountNumber: "6254727989",
        accountName,
      },
    ],
    identityType: input.identity?.type ?? null,
    gateway: "monnify",
    metadata: null,
    failureReason: null,
    productId: "product-1",
    organizationId: "org-1",
    createdAt: new Date().toISOString(),
    deallocatedAt: null,
    ...overrides,
  };
}

function makeStubProvider(handlers: {
  create?: (
    input: HePaidCreateVirtualAccountInput,
    idempotencyKey: string,
  ) => Promise<HePaidVirtualAccount> | HePaidVirtualAccount;
  get?: (reference: string) => Promise<HePaidVirtualAccount> | HePaidVirtualAccount;
} = {}) {
  const calls: {
    create: Array<{
      input: HePaidCreateVirtualAccountInput;
      idempotencyKey: string;
    }>;
    get: string[];
  } = { create: [], get: [] };

  const provider: HePaidProvider = {
    async createVirtualAccount(input, idempotencyKey) {
      calls.create.push({ input, idempotencyKey });
      return handlers.create
        ? handlers.create(input, idempotencyKey)
        : activeDto(input);
    },
    async getVirtualAccount(reference) {
      calls.get.push(reference);
      if (handlers.get) return handlers.get(reference);
      throw new HePaidError("not_found", "HePaid resource not found.", {
        status: 404,
      });
    },
    async listVirtualAccountTransactions() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async verifyTransaction() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async listBanks() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async resolveBankAccount() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async createTransfer() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async getTransfer() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
    async listTransfers() {
      throw new HePaidError("not_implemented", "Not used in this test.");
    },
  };

  return { provider, calls };
}

async function approveUser(
  user: VerifiedUser,
  options: {
    idType?: "bvn" | "nin" | "international";
    identifier?: string;
    insertKyc?: boolean;
  } = {},
) {
  const idType = options.idType ?? "bvn";
  const identifier =
    options.identifier ??
    (idType === "nin" ? NIN : idType === "international" ? "P12345678" : BVN);
  const now = new Date();
  await db
    .insert(schema.userProfiles)
    .values({
      userId: user.user.id,
      countryCode: "NG",
      phone: "08012345678",
      phoneE164: "+2348012345678",
      kycStatus: "approved",
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: schema.userProfiles.userId,
      set: {
        countryCode: "NG",
        phone: "08012345678",
        phoneE164: "+2348012345678",
        kycStatus: "approved",
        updatedAt: now,
      },
    });

  if (options.insertKyc === false) return;

  const encryptedIdentifier =
    idType === "international"
      ? encryptIdentifier(
          JSON.stringify({
            documentNumber: identifier,
            documentType: "passport",
            dateOfBirth: "1990-01-01",
            address: null,
          }),
        )
      : encryptIdentifier(identifier);

  await db.insert(schema.kycVerifications).values({
    userId: user.user.id,
    provider: "dojah",
    providerReference: `kyc-${crypto.randomUUID()}`,
    idType,
    idLast4: identifier.slice(-4),
    encryptedIdentifier,
    status: "approved",
    livenessStatus: "passed",
    submittedAt: now,
    approvedAt: now,
  });
}

beforeEach(async () => {
  await db.delete(schema.salaryAccounts);
  await db.delete(schema.kycVerifications);
  await db.delete(schema.userProfiles);
  await db.delete(schema.auditLogs);
  await db.delete(schema.rateLimits);
});

afterEach(() => {
  setHePaidProvider(null);
});

afterAll(async () => {
  await db.delete(schema.salaryAccounts);
  await db.delete(schema.kycVerifications);
  await db.delete(schema.userProfiles);
  await db.delete(schema.auditLogs);
  await client.end({ timeout: 5 });
});

describe("salary account provisioning API", () => {
  it("rejects unauthenticated requests", async () => {
    const getRes = await getSalaryAccount();
    expect(getRes.status).toBe(401);
    expect(await getRes.json()).toEqual({
      error: { code: "UNAUTHORIZED", message: "Sign in to continue." },
    });

    const postRes = await provisionSalaryAccount();
    expect(postRes.status).toBe(401);
  });

  it("returns no account for a new user and blocks provisioning until KYC is approved", async () => {
    const user = await registerVerifiedUser(db);
    const { provider, calls } = makeStubProvider();
    setHePaidProvider(provider);

    const getRes = await getSalaryAccount(user.cookie);
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({ data: { salaryAccount: null } });

    const postRes = await provisionSalaryAccount(user.cookie);
    expect(postRes.status).toBe(403);
    const body = await postRes.json();
    expect(body.error).toMatchObject({
      code: "KYC_NOT_APPROVED",
      message: "Verify your identity to unlock this financial action.",
      details: { kycStatus: "not_started" },
    });
    expect(calls.create).toHaveLength(0);
    expect(calls.get).toHaveLength(0);

    const rows = await db.select().from(schema.salaryAccounts);
    expect(rows).toHaveLength(0);
  });

  it("provisions an active salary account once and stores provider details", async () => {
    const user = await registerVerifiedUser(db, {
      firstName: "Ada",
      lastName: "Lovelace",
    });
    await approveUser(user);
    const { provider, calls } = makeStubProvider();
    setHePaidProvider(provider);

    const res = await provisionSalaryAccount(user.cookie);
    expect(res.status).toBe(201);
    const body = await res.json();
    const view = body.data.salaryAccount;

    expect(view).toMatchObject({
      status: "active",
      statusLabel: "Ready",
      currency: "NGN",
      bankCode: "50515",
      bankName: "Moniepoint Microfinance Bank",
      accountNumber: "6254727989",
      accountName: "Ada Lovelace",
      failureReason: null,
      failureMessage: null,
      canRetry: false,
    });
    expect(view.id).toBeTruthy();
    expect(view.provisionedAt).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain(BVN);
    expect(JSON.stringify(body)).not.toContain("product-1");

    expect(calls.create).toHaveLength(1);
    expect(calls.get).toHaveLength(0);
    const expectedReference = `salary_${user.user.id}`;
    expect(calls.create[0]).toEqual({
      input: {
        reference: expectedReference,
        customer: {
          email: user.email,
          name: "Ada Lovelace",
          externalId: user.user.id,
        },
        accountName: "Ada Lovelace",
        currency: "NGN",
        identity: { type: "Bvn", number: BVN },
      },
      idempotencyKey: `salary-account:${expectedReference}`,
    });

    const [row] = await db
      .select()
      .from(schema.salaryAccounts)
      .where(eq(schema.salaryAccounts.userId, user.user.id));
    expect(row).toMatchObject({
      provider: "hepaid",
      providerReference: expectedReference,
      status: "active",
      currency: "NGN",
      bankCode: "50515",
      bankName: "Moniepoint Microfinance Bank",
      accountNumber: "6254727989",
      accountName: "Ada Lovelace",
      failureReason: null,
    });
    expect(row.providerAccountId).toBeTruthy();
    expect(row.provisionedAt).toBeTruthy();
    expect(row.metadata).toMatchObject({
      attempt: 1,
      mode: "Test",
      gateway: "monnify",
    });

    const auditRows = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.entityId, row.id));
    const actions = auditRows.map((entry) => entry.action).sort();
    expect(actions).toEqual([
      "salary_account.provisioned",
      "salary_account.provisioning_started",
    ]);
    const auditText = JSON.stringify(auditRows);
    expect(auditText).not.toContain(BVN);
    expect(auditText).not.toContain("6254727989");
    expect(auditText).toContain("7989");
  });

  it("returns the same account on repeat calls without calling HePaid again", async () => {
    const user = await registerVerifiedUser(db);
    await approveUser(user);
    const { provider, calls } = makeStubProvider();
    setHePaidProvider(provider);

    const firstRes = await provisionSalaryAccount(user.cookie);
    expect(firstRes.status).toBe(201);
    const first = (await firstRes.json()).data.salaryAccount;

    const secondRes = await provisionSalaryAccount(user.cookie);
    expect(secondRes.status).toBe(200);
    const second = (await secondRes.json()).data.salaryAccount;

    expect(second.id).toBe(first.id);
    expect(second.accountNumber).toBe(first.accountNumber);
    expect(second.accountName).toBe(first.accountName);
    expect(calls.create).toHaveLength(1);
    expect(calls.get).toHaveLength(0);

    const rows = await db
      .select()
      .from(schema.salaryAccounts)
      .where(eq(schema.salaryAccounts.userId, user.user.id));
    expect(rows).toHaveLength(1);
  });

  it("handles concurrent provisioning calls with one account row and deterministic provider keys", async () => {
    const user = await registerVerifiedUser(db);
    await approveUser(user);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { provider, calls } = makeStubProvider({
      create: async (input) => {
        await gate;
        return activeDto(input);
      },
    });
    setHePaidProvider(provider);

    const first = provisionSalaryAccount(user.cookie);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = provisionSalaryAccount(user.cookie);
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();

    const responses = await Promise.all([first, second]);
    expect(responses.map((res) => res.status).sort()).toEqual([200, 201]);
    const views = await Promise.all(
      responses.map(async (res) => (await res.json()).data.salaryAccount),
    );
    expect(views[0].id).toBe(views[1].id);
    expect(views[0].accountNumber).toBe(views[1].accountNumber);

    const rows = await db
      .select()
      .from(schema.salaryAccounts)
      .where(eq(schema.salaryAccounts.userId, user.user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("active");

    const reference = `salary_${user.user.id}`;
    expect(calls.create.length).toBeGreaterThanOrEqual(1);
    for (const call of calls.create) {
      expect(call.input.reference).toBe(reference);
      expect(call.idempotencyKey).toBe(`salary-account:${reference}`);
    }
  });

  it("keeps pending accounts, refreshes them from HePaid, and returns the same row", async () => {
    const user = await registerVerifiedUser(db);
    await approveUser(user);
    let remoteStatus: "Pending" | "Active" = "Pending";
    const { provider, calls } = makeStubProvider({
      create: (input) =>
        activeDto(input, {
          status: "Pending",
          accounts: [],
          accountName: null,
        }),
      get: (reference) => {
        if (remoteStatus === "Active") {
          return activeDto({
            reference,
            customer: { email: user.email },
            accountName: "Ada Lovelace",
          });
        }
        return activeDto(
          {
            reference,
            customer: { email: user.email },
          },
          { status: "Pending", accounts: [], accountName: null },
        );
      },
    });
    setHePaidProvider(provider);

    const firstRes = await provisionSalaryAccount(user.cookie);
    expect(firstRes.status).toBe(201);
    const first = (await firstRes.json()).data.salaryAccount;
    expect(first).toMatchObject({
      status: "pending",
      statusLabel: "Setting up",
      accountNumber: null,
      bankName: null,
      accountName: null,
      provisionedAt: null,
      canRetry: false,
    });

    const pendingAgain = await provisionSalaryAccount(user.cookie);
    expect(pendingAgain.status).toBe(200);
    const pendingView = (await pendingAgain.json()).data.salaryAccount;
    expect(pendingView).toMatchObject({
      id: first.id,
      status: "pending",
    });
    expect(calls.create).toHaveLength(1);
    expect(calls.get).toHaveLength(1);

    remoteStatus = "Active";
    const refreshed = await getSalaryAccount(user.cookie, "?refresh=1");
    expect(refreshed.status).toBe(200);
    const refreshedView = (await refreshed.json()).data.salaryAccount;
    expect(refreshedView).toMatchObject({
      id: first.id,
      status: "active",
      statusLabel: "Ready",
      bankName: "Moniepoint Microfinance Bank",
      accountNumber: "6254727989",
    });
    expect(refreshedView.provisionedAt).toBeTruthy();
    expect(calls.create).toHaveLength(1);
    expect(calls.get).toHaveLength(2);

    const repeat = await provisionSalaryAccount(user.cookie);
    expect(repeat.status).toBe(200);
    expect((await repeat.json()).data.salaryAccount).toMatchObject({
      id: first.id,
      status: "active",
      accountNumber: "6254727989",
    });
    expect(calls.create).toHaveLength(1);
    expect(calls.get).toHaveLength(2);

    const rows = await db
      .select()
      .from(schema.salaryAccounts)
      .where(eq(schema.salaryAccounts.userId, user.user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("active");
  });

  it("records a failed provisioning attempt and retries with a new provider reference", async () => {
    const user = await registerVerifiedUser(db);
    await approveUser(user);
    let attempt = 0;
    const { provider, calls } = makeStubProvider({
      create: (input) => {
        attempt += 1;
        if (attempt === 1) {
          return activeDto(input, {
            status: "Failed",
            accounts: [],
            accountName: null,
            failureReason: "gateway refused the account",
          });
        }
        return activeDto(input, {
          accounts: [
            {
              bankCode: "50515",
              bankName: "Moniepoint Microfinance Bank",
              accountNumber: "0123456789",
              accountName: input.accountName ?? "PaySplit user",
            },
          ],
        });
      },
    });
    setHePaidProvider(provider);

    const firstRes = await provisionSalaryAccount(user.cookie);
    expect(firstRes.status).toBe(201);
    const failed = (await firstRes.json()).data.salaryAccount;
    expect(failed).toMatchObject({
      status: "failed",
      statusLabel: "Setup failed",
      accountNumber: null,
      failureReason: "gateway_refused",
      failureMessage: "The bank couldn't open your salary account. Please try again.",
      canRetry: true,
    });
    expect(JSON.stringify(failed)).not.toContain("gateway refused the account");

    const retryRes = await provisionSalaryAccount(user.cookie);
    expect(retryRes.status).toBe(200);
    const active = (await retryRes.json()).data.salaryAccount;
    expect(active).toMatchObject({
      id: failed.id,
      status: "active",
      statusLabel: "Ready",
      accountNumber: "0123456789",
      failureReason: null,
      failureMessage: null,
      canRetry: false,
    });
    expect(active.provisionedAt).toBeTruthy();

    const firstReference = `salary_${user.user.id}`;
    const secondReference = `salary_${user.user.id}:2`;
    expect(calls.create).toHaveLength(2);
    expect(calls.create.map((call) => call.input.reference)).toEqual([
      firstReference,
      secondReference,
    ]);
    expect(calls.create.map((call) => call.idempotencyKey)).toEqual([
      `salary-account:${firstReference}`,
      `salary-account:${secondReference}`,
    ]);

    const rows = await db
      .select()
      .from(schema.salaryAccounts)
      .where(eq(schema.salaryAccounts.userId, user.user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: failed.id,
      status: "active",
      providerReference: secondReference,
      accountNumber: "0123456789",
    });
    expect(rows[0].metadata).toMatchObject({ attempt: 2 });
  });

  it("maps a provider business refusal to a safe failed state", async () => {
    const user = await registerVerifiedUser(db);
    await approveUser(user);
    const { provider } = makeStubProvider({
      create: () => {
        throw new HePaidError(
          "identity_required",
          "provider echoed hp_test_sk_secret_value",
          { status: 422 },
        );
      },
    });
    setHePaidProvider(provider);

    const res = await provisionSalaryAccount(user.cookie);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data.salaryAccount).toMatchObject({
      status: "failed",
      failureReason: "identity_required",
      failureMessage:
        "We need your BVN or NIN from identity verification before we can set up your salary account.",
      accountNumber: null,
      canRetry: true,
    });
    expect(JSON.stringify(body)).not.toContain("hp_test_sk_secret_value");
    expect(JSON.stringify(body)).not.toContain("provider echoed");
  });

  it("keeps the account pending on provider timeouts and recovers on retry with the same key", async () => {
    const user = await registerVerifiedUser(db);
    await approveUser(user);
    let createCalls = 0;
    const { provider, calls } = makeStubProvider({
      create: (input) => {
        createCalls += 1;
        if (createCalls === 1) {
          throw new HePaidError("timeout", "HePaid request timed out.", {
            retryable: true,
          });
        }
        return activeDto(input);
      },
      get: () => {
        throw new HePaidError("not_found", "HePaid resource not found.", {
          status: 404,
        });
      },
    });
    setHePaidProvider(provider);

    const firstRes = await provisionSalaryAccount(user.cookie);
    expect(firstRes.status).toBe(503);
    expect(await firstRes.json()).toEqual({
      error: {
        code: "SALARY_ACCOUNT_PROVIDER_UNAVAILABLE",
        message: "We couldn't reach the salary account provider. Please try again.",
      },
    });

    const [pendingRow] = await db
      .select()
      .from(schema.salaryAccounts)
      .where(eq(schema.salaryAccounts.userId, user.user.id));
    expect(pendingRow.status).toBe("pending");

    const retryRes = await provisionSalaryAccount(user.cookie);
    expect(retryRes.status).toBe(200);
    expect((await retryRes.json()).data.salaryAccount).toMatchObject({
      id: pendingRow.id,
      status: "active",
      accountNumber: "6254727989",
    });

    const reference = `salary_${user.user.id}`;
    expect(calls.get).toEqual([reference]);
    expect(calls.create).toHaveLength(2);
    for (const call of calls.create) {
      expect(call.input.reference).toBe(reference);
      expect(call.idempotencyKey).toBe(`salary-account:${reference}`);
    }

    const rows = await db
      .select()
      .from(schema.salaryAccounts)
      .where(eq(schema.salaryAccounts.userId, user.user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("active");
  });

  it("rejects approved users without a BVN or NIN verification", async () => {
    const user = await registerVerifiedUser(db);
    await approveUser(user, { idType: "international" });
    const { provider, calls } = makeStubProvider();
    setHePaidProvider(provider);

    const res = await provisionSalaryAccount(user.cookie);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: {
        code: "IDENTITY_REQUIRED",
        message: "Verify your BVN or NIN before setting up your salary account.",
      },
    });
    expect(calls.create).toHaveLength(0);
    const rows = await db.select().from(schema.salaryAccounts);
    expect(rows).toHaveLength(0);
  });

  it("rejects approved profiles that have no verification record", async () => {
    const user = await registerVerifiedUser(db);
    await approveUser(user, { insertKyc: false });
    const { provider, calls } = makeStubProvider();
    setHePaidProvider(provider);

    const res = await provisionSalaryAccount(user.cookie);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("IDENTITY_REQUIRED");
    expect(calls.create).toHaveLength(0);
  });

  it("isolates salary accounts between users", async () => {
    const userA = await registerVerifiedUser(db, { firstName: "Ada" });
    const userB = await registerVerifiedUser(db, { firstName: "Grace" });
    await approveUser(userA, { idType: "bvn", identifier: BVN });
    await approveUser(userB, { idType: "nin", identifier: NIN });

    let accountCounter = 0;
    const { provider, calls } = makeStubProvider({
      create: (input) => {
        accountCounter += 1;
        return activeDto(input, {
          accounts: [
            {
              bankCode: "50515",
              bankName: "Moniepoint Microfinance Bank",
              accountNumber: `625472798${accountCounter}`,
              accountName: input.accountName ?? "PaySplit user",
            },
          ],
        });
      },
    });
    setHePaidProvider(provider);

    const aRes = await provisionSalaryAccount(userA.cookie);
    expect(aRes.status).toBe(201);
    const accountA = (await aRes.json()).data.salaryAccount;

    const bBefore = await getSalaryAccount(userB.cookie);
    expect(bBefore.status).toBe(200);
    expect(await bBefore.json()).toEqual({ data: { salaryAccount: null } });

    const bRes = await provisionSalaryAccount(userB.cookie);
    expect(bRes.status).toBe(201);
    const accountB = (await bRes.json()).data.salaryAccount;

    expect(accountA.accountNumber).toBe("6254727981");
    expect(accountB.accountNumber).toBe("6254727982");
    expect(accountA.id).not.toBe(accountB.id);
    expect(calls.create.map((call) => call.input.identity?.type)).toEqual([
      "Bvn",
      "Nin",
    ]);

    const aAgain = await getSalaryAccount(userA.cookie);
    expect((await aAgain.json()).data.salaryAccount).toMatchObject({
      id: accountA.id,
      accountNumber: "6254727981",
    });
    const bAgain = await getSalaryAccount(userB.cookie);
    expect((await bAgain.json()).data.salaryAccount).toMatchObject({
      id: accountB.id,
      accountNumber: "6254727982",
    });
  });

  it("returns deallocated accounts but refuses to reopen them", async () => {
    const user = await registerVerifiedUser(db);
    await approveUser(user);
    const { provider, calls } = makeStubProvider();
    setHePaidProvider(provider);

    await db.insert(schema.salaryAccounts).values({
      userId: user.user.id,
      provider: "hepaid",
      providerReference: `salary_${user.user.id}`,
      providerAccountId: "provider-account-closed",
      status: "deallocated",
      bankCode: "50515",
      bankName: "Moniepoint Microfinance Bank",
      accountNumber: "6254727989",
      accountName: "Ada Lovelace",
      provisionedAt: new Date(),
    });

    const getRes = await getSalaryAccount(user.cookie);
    expect(getRes.status).toBe(200);
    expect((await getRes.json()).data.salaryAccount).toMatchObject({
      status: "deallocated",
      statusLabel: "Closed",
      bankName: "Moniepoint Microfinance Bank",
      accountNumber: "6254727989",
    });

    const postRes = await provisionSalaryAccount(user.cookie);
    expect(postRes.status).toBe(409);
    expect(await postRes.json()).toEqual({
      error: {
        code: "SALARY_ACCOUNT_CLOSED",
        message: "This salary account is closed and can't be reopened.",
      },
    });
    expect(calls.create).toHaveLength(0);
  });

  it("keeps the stored pending state when a refresh cannot reach HePaid", async () => {
    const user = await registerVerifiedUser(db);
    await approveUser(user);
    const { provider } = makeStubProvider({
      create: (input) =>
        activeDto(input, {
          status: "Pending",
          accounts: [],
          accountName: null,
        }),
      get: () => {
        throw new HePaidError("gateway_unavailable", "HePaid gateway is unavailable.", {
          status: 502,
          retryable: true,
        });
      },
    });
    setHePaidProvider(provider);

    const created = await provisionSalaryAccount(user.cookie);
    expect(created.status).toBe(201);
    const pending = (await created.json()).data.salaryAccount;
    expect(pending.status).toBe("pending");

    const refreshed = await getSalaryAccount(user.cookie, "?refresh=1");
    expect(refreshed.status).toBe(200);
    expect((await refreshed.json()).data.salaryAccount).toMatchObject({
      id: pending.id,
      status: "pending",
      accountNumber: null,
    });
  });
});
