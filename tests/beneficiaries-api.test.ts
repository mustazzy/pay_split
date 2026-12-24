import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  GET as beneficiariesGET,
  POST as beneficiariesPOST,
} from "@/app/api/v1/beneficiaries/route";
import {
  DELETE as beneficiaryDELETE,
  GET as beneficiaryGET,
  PATCH as beneficiaryPATCH,
} from "@/app/api/v1/beneficiaries/[id]/route";
import {
  revealBeneficiaryAccountNumber,
} from "@/lib/beneficiaries/protection";
import * as schema from "@/lib/db/schema";
import { HePaidError } from "@/lib/hepaid/errors";
import { setHePaidProvider } from "@/lib/hepaid/provider";
import {
  createStubHePaidProvider,
  type StubHePaidProvider,
  type StubProviderOverrides,
} from "./stubs/hepaid-provider";
import { createTestDb } from "./helpers/db";
import {
  apiRequest,
  registerVerifiedUser,
  type VerifiedUser,
} from "./helpers/auth";

const { db, client } = createTestDb();
const createdUserIds = new Set<string>();
let stub: StubHePaidProvider;

function useProvider(overrides: StubProviderOverrides = {}) {
  stub = createStubHePaidProvider(overrides);
  setHePaidProvider(stub.provider);
  return stub;
}

async function createUser(): Promise<VerifiedUser> {
  const user = await registerVerifiedUser(db);
  createdUserIds.add(user.user.id);
  return user;
}

function listBeneficiariesRequest(cookie?: string) {
  return beneficiariesGET(
    apiRequest("/api/v1/beneficiaries", { cookies: cookie }),
  );
}

function createBeneficiaryRequest(cookie: string | undefined, body: unknown) {
  return beneficiariesPOST(
    apiRequest("/api/v1/beneficiaries", {
      method: "POST",
      body,
      cookies: cookie,
    }),
  );
}

function createBeneficiaryRawRequest(cookie: string, rawBody: string) {
  return beneficiariesPOST(
    apiRequest("/api/v1/beneficiaries", {
      method: "POST",
      rawBody,
      cookies: cookie,
    }),
  );
}

function getBeneficiaryRequest(
  cookie: string | undefined,
  beneficiaryId: string,
  query = "",
) {
  return beneficiaryGET(
    apiRequest(`/api/v1/beneficiaries/${beneficiaryId}${query}`, {
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: beneficiaryId }) },
  );
}

function patchBeneficiaryRequest(
  cookie: string | undefined,
  beneficiaryId: string,
  body: unknown,
) {
  return beneficiaryPATCH(
    apiRequest(`/api/v1/beneficiaries/${beneficiaryId}`, {
      method: "PATCH",
      body,
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: beneficiaryId }) },
  );
}

function deleteBeneficiaryRequest(
  cookie: string | undefined,
  beneficiaryId: string,
) {
  return beneficiaryDELETE(
    apiRequest(`/api/v1/beneficiaries/${beneficiaryId}`, {
      method: "DELETE",
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: beneficiaryId }) },
  );
}

async function createBeneficiary(
  cookie: string,
  overrides: Record<string, unknown> = {},
): Promise<Record<string, unknown> & { id: string }> {
  const response = await createBeneficiaryRequest(cookie, {
    name: "Landlord",
    category: "rent",
    bankCode: "058",
    accountNumber: "0123456789",
    ...overrides,
  });
  expect(response.status).toBe(201);
  return (await response.json()).data.beneficiary;
}

async function insertRule(
  userId: string,
  beneficiaryId: string,
  overrides: Partial<typeof schema.splitRules.$inferInsert> = {},
) {
  const [rule] = await db
    .insert(schema.splitRules)
    .values({
      userId,
      name: "Landlord rule",
      destinationType: "beneficiary",
      beneficiaryId,
      method: "fixed",
      value: 50_000,
      priority: 1,
      status: "active",
      activatedAt: new Date(),
      ...overrides,
    })
    .returning();
  return rule;
}

async function seedTransferHistory(
  userId: string,
  beneficiaryId: string,
  ruleId: string,
  options: { accountNumberMasked?: string; accountName?: string } = {},
) {
  const [execution] = await db
    .insert(schema.splitExecutions)
    .values({
      userId,
      trigger: "manual",
      reference: `exec:beneficiary-api:${randomUUID()}`,
      sourceAmountMinor: 50_000,
      allocatedBeneficiaryMinor: 50_000,
      status: "successful",
      completedAt: new Date(),
    })
    .returning();
  const [allocation] = await db
    .insert(schema.splitAllocations)
    .values({
      executionId: execution.id,
      ruleId,
      idempotencyRef: `alloc:beneficiary-api:${randomUUID()}`,
      ruleName: "Landlord rule",
      destinationType: "beneficiary",
      destinationId: beneficiaryId,
      destinationName: "Landlord",
      method: "fixed",
      value: 50_000,
      priority: 1,
      requestedMinor: 50_000,
      availableBeforeMinor: 50_000,
      allocatedMinor: 50_000,
      status: "succeeded",
    })
    .returning();
  const [transfer] = await db
    .insert(schema.transfers)
    .values({
      userId,
      allocationId: allocation.id,
      beneficiaryId,
      provider: "hepaid",
      providerReference: `trf:beneficiary-api:${randomUUID()}`,
      idempotencyKey: `trf:beneficiary-api:${randomUUID()}`,
      amountMinor: 50_000,
      feeMinor: 0,
      currency: "NGN",
      status: "succeeded",
      bankCode: "058",
      accountNumberMasked: options.accountNumberMasked ?? "••••••6789",
      accountName: options.accountName ?? "ADA OBI",
      attemptCount: 1,
      completedAt: new Date(),
    })
    .returning();
  return { execution, allocation, transfer };
}

async function cleanupFixtures() {
  const userIds = [...createdUserIds];
  if (userIds.length === 0) return;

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

  try {
    await db
      .delete(schema.transfers)
      .where(inArray(schema.transfers.userId, userIds));
    const executions = await db
      .select({ id: schema.splitExecutions.id })
      .from(schema.splitExecutions)
      .where(inArray(schema.splitExecutions.userId, userIds));
    if (executions.length > 0) {
      await db.delete(schema.splitAllocations).where(
        inArray(
          schema.splitAllocations.executionId,
          executions.map((execution) => execution.id),
        ),
      );
    }
    await db
      .delete(schema.splitExecutions)
      .where(inArray(schema.splitExecutions.userId, userIds));
    await db
      .delete(schema.splitRules)
      .where(inArray(schema.splitRules.userId, userIds));
    await db
      .delete(schema.beneficiaries)
      .where(inArray(schema.beneficiaries.userId, userIds));
    await db
      .delete(schema.auditLogs)
      .where(inArray(schema.auditLogs.actorId, userIds));
    await db
      .delete(schema.userProfiles)
      .where(inArray(schema.userProfiles.userId, userIds));
    await db.delete(schema.users).where(inArray(schema.users.id, userIds));
  } finally {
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
}

beforeEach(() => {
  useProvider();
});

afterEach(async () => {
  setHePaidProvider(null);
  await cleanupFixtures();
  createdUserIds.clear();
});

afterAll(async () => {
  setHePaidProvider(null);
  await cleanupFixtures();
  await client.end({ timeout: 5 });
});

describe("beneficiaries API", () => {
  it("requires authentication for every beneficiary endpoint", async () => {
    const id = randomUUID();

    expect((await listBeneficiariesRequest()).status).toBe(401);
    expect(
      (
        await createBeneficiaryRequest(undefined, {
          name: "Landlord",
          category: "rent",
          bankCode: "058",
          accountNumber: "0123456789",
        })
      ).status,
    ).toBe(401);
    expect((await getBeneficiaryRequest(undefined, id)).status).toBe(401);
    expect(
      (await patchBeneficiaryRequest(undefined, id, { name: "New" })).status,
    ).toBe(401);
    expect((await deleteBeneficiaryRequest(undefined, id)).status).toBe(401);
    expect(stub.calls.resolveBankAccount).toHaveLength(0);
  });

  it("creates a beneficiary via HePaid account resolution and masks the account number", async () => {
    const user = await createUser();

    const response = await createBeneficiaryRequest(user.cookie, {
      name: "  Landlord  ",
      category: "rent",
      bankCode: " 058 ",
      accountNumber: "012-345 6789",
      narration: "  Rent payment  ",
    });
    expect(response.status).toBe(201);
    const body = await response.json();
    const beneficiary = body.data.beneficiary;

    expect(stub.calls.resolveBankAccount).toEqual([
      {
        currency: "NGN",
        bankCode: "058",
        accountNumber: "0123456789",
      },
    ]);
    expect(beneficiary).toMatchObject({
      name: "Landlord",
      category: "rent",
      bankCode: "058",
      bankName: "Guaranty Trust Bank",
      accountNumberMasked: "••••••6789",
      accountName: "ADA OBI",
      narration: "Rent payment",
      linkedRule: null,
      recentTransfers: [],
    });
    expect(beneficiary.resolvedAt).toBeTruthy();
    expect(beneficiary.userId).toBeUndefined();
    expect(beneficiary.accountNumber).toBeUndefined();
    expect(beneficiary.accountNumberEncrypted).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("0123456789");

    const [row] = await db
      .select()
      .from(schema.beneficiaries)
      .where(eq(schema.beneficiaries.id, beneficiary.id));
    expect(row.userId).toBe(user.user.id);
    expect(row.accountNumberEncrypted).not.toContain("0123456789");
    expect(revealBeneficiaryAccountNumber(row.accountNumberEncrypted)).toBe(
      "0123456789",
    );
    expect(row.accountNumberMasked).toBe("••••••6789");
  });

  it("falls back to the HePaid bank list when account resolution omits the bank name", async () => {
    useProvider({
      resolveBankAccount: async (input) => ({
        bankCode: input.bankCode,
        accountNumber: input.accountNumber,
        accountName: "ADA OBI",
        bankName: null,
      }),
    });
    const user = await createUser();

    const response = await createBeneficiaryRequest(user.cookie, {
      name: "Landlord",
      category: "rent",
      bankCode: "035",
      accountNumber: "0123456789",
    });
    expect(response.status).toBe(201);
    const beneficiary = (await response.json()).data.beneficiary;
    expect(beneficiary.bankName).toBe("Wema Bank");
    expect(stub.calls.listBanks).toEqual(["NGN"]);

    // A client-supplied bank name is used when both resolve and list omit it.
    useProvider({
      resolveBankAccount: async (input) => ({
        bankCode: input.bankCode,
        accountNumber: input.accountNumber,
        accountName: "ADA OBI",
        bankName: null,
      }),
      listBanks: async () => [],
    });
    const fallback = await createBeneficiaryRequest(user.cookie, {
      name: "Family",
      category: "family",
      bankCode: "999",
      bankName: "Custom Bank",
      accountNumber: "0123456789",
    });
    expect(fallback.status).toBe(201);
    expect((await fallback.json()).data.beneficiary.bankName).toBe(
      "Custom Bank",
    );
  });

  it("rejects invalid beneficiary payloads and unresolvable accounts", async () => {
    const user = await createUser();

    const cases: Array<{ body: unknown; field: string }> = [
      {
        body: {
          category: "rent",
          bankCode: "058",
          accountNumber: "0123456789",
        },
        field: "name",
      },
      {
        body: {
          name: "Landlord",
          category: "friends",
          bankCode: "058",
          accountNumber: "0123456789",
        },
        field: "category",
      },
      {
        body: {
          name: "Landlord",
          category: "rent",
          bankCode: " ",
          accountNumber: "0123456789",
        },
        field: "bankCode",
      },
      {
        body: {
          name: "Landlord",
          category: "rent",
          bankCode: "058",
          accountNumber: "12345",
        },
        field: "accountNumber",
      },
      {
        body: {
          name: "Landlord",
          category: "rent",
          bankCode: "058",
          accountNumber: "01234567890",
        },
        field: "accountNumber",
      },
      {
        body: {
          name: "Landlord",
          category: "rent",
          bankCode: "058",
          accountNumber: "0123456789",
          narration: "x".repeat(101),
        },
        field: "narration",
      },
    ];

    for (const testCase of cases) {
      const response = await createBeneficiaryRequest(
        user.cookie,
        testCase.body,
      );
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.code).toBe("VALIDATION_ERROR");
      expect(body.error.fields[testCase.field]).toBeTruthy();
    }
    expect(stub.calls.resolveBankAccount).toHaveLength(0);

    const malformed = await createBeneficiaryRawRequest(user.cookie, "{");
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe("INVALID_JSON");

    useProvider({
      resolveBankAccount: async () => {
        throw new HePaidError("invalid_recipient", "Invalid recipient", {
          status: 422,
        });
      },
    });
    const rejected = await createBeneficiaryRequest(user.cookie, {
      name: "Landlord",
      category: "rent",
      bankCode: "058",
      accountNumber: "0123456789",
    });
    expect(rejected.status).toBe(422);
    const rejectedBody = await rejected.json();
    expect(rejectedBody.error.code).toBe("ACCOUNT_RESOLUTION_FAILED");
    expect(rejectedBody.error.message).toContain("resolve");

    useProvider({
      resolveBankAccount: async () => {
        throw new HePaidError("timeout", "Provider timed out", {
          status: 504,
          retryable: true,
        });
      },
    });
    const unavailable = await createBeneficiaryRequest(user.cookie, {
      name: "Landlord",
      category: "rent",
      bankCode: "058",
      accountNumber: "0123456789",
    });
    expect(unavailable.status).toBe(503);
    expect((await unavailable.json()).error.code).toBe(
      "ACCOUNT_RESOLUTION_UNAVAILABLE",
    );

    const rows = await db
      .select()
      .from(schema.beneficiaries)
      .where(eq(schema.beneficiaries.userId, user.user.id));
    expect(rows).toHaveLength(0);
  });

  it("lists only the user's active beneficiaries and hides other users' records", async () => {
    const owner = await createUser();
    const other = await createUser();

    const kept = await createBeneficiary(owner.cookie, {
      name: "Landlord",
      category: "rent",
    });
    const removed = await createBeneficiary(owner.cookie, {
      name: "Old beneficiary",
      category: "other",
    });
    await createBeneficiary(other.cookie, {
      name: "Mum",
      category: "family",
    });

    const deleteResponse = await deleteBeneficiaryRequest(
      owner.cookie,
      removed.id,
    );
    expect(deleteResponse.status).toBe(200);

    const listResponse = await listBeneficiariesRequest(owner.cookie);
    expect(listResponse.status).toBe(200);
    const { beneficiaries } = (await listResponse.json()).data;
    expect(beneficiaries).toHaveLength(1);
    expect(beneficiaries[0]).toMatchObject({
      id: kept.id,
      name: "Landlord",
      accountNumberMasked: "••••••6789",
    });
    expect(JSON.stringify(beneficiaries)).not.toContain("0123456789");

    const otherList = await listBeneficiariesRequest(other.cookie);
    const otherBeneficiaries = (await otherList.json()).data.beneficiaries;
    expect(otherBeneficiaries).toHaveLength(1);
    expect(otherBeneficiaries[0].name).toBe("Mum");

    expect((await getBeneficiaryRequest(other.cookie, kept.id)).status).toBe(
      404,
    );
    expect(
      (
        await patchBeneficiaryRequest(other.cookie, kept.id, {
          name: "Hijacked",
        })
      ).status,
    ).toBe(404);
    expect(
      (await deleteBeneficiaryRequest(other.cookie, kept.id)).status,
    ).toBe(404);

    const [row] = await db
      .select()
      .from(schema.beneficiaries)
      .where(eq(schema.beneficiaries.id, kept.id));
    expect(row.name).toBe("Landlord");
    expect(row.deletedAt).toBeNull();
  });

  it("returns detail with masked fields, linked rule and recent transfers", async () => {
    const user = await createUser();
    const beneficiary = await createBeneficiary(user.cookie);
    const rule = await insertRule(user.user.id, beneficiary.id);
    const { transfer } = await seedTransferHistory(
      user.user.id,
      beneficiary.id,
      rule.id,
    );

    const response = await getBeneficiaryRequest(
      user.cookie,
      beneficiary.id,
    );
    expect(response.status).toBe(200);
    const detail = (await response.json()).data.beneficiary;
    expect(detail).toMatchObject({
      id: beneficiary.id,
      accountNumberMasked: "••••••6789",
      accountName: "ADA OBI",
      linkedRule: {
        id: rule.id,
        name: "Landlord rule",
        method: "fixed",
        value: 50_000,
        priority: 1,
        status: "active",
      },
      recentTransfers: [
        {
          id: transfer.id,
          providerReference: transfer.providerReference,
          status: "succeeded",
          amountMinor: 50_000,
          accountNumberMasked: "••••••6789",
        },
      ],
    });
    expect(detail.accountNumber).toBeUndefined();
    expect(detail.accountNumberEncrypted).toBeUndefined();
    expect(JSON.stringify(detail)).not.toContain("0123456789");

    const limited = await getBeneficiaryRequest(
      user.cookie,
      beneficiary.id,
      "?transferLimit=0",
    );
    expect(limited.status).toBe(200);
    expect((await limited.json()).data.beneficiary.recentTransfers).toHaveLength(
      1,
    );

    const [row] = await db
      .select()
      .from(schema.beneficiaries)
      .where(
        and(
          eq(schema.beneficiaries.id, beneficiary.id),
          eq(schema.beneficiaries.userId, user.user.id),
        ),
      );
    expect(row).toBeTruthy();
  });

  it("edits details without provider calls and revalidates bank/account changes", async () => {
    const user = await createUser();
    const beneficiary = await createBeneficiary(user.cookie, {
      narration: "Initial",
    });
    expect(stub.calls.resolveBankAccount).toHaveLength(1);

    const nameUpdate = await patchBeneficiaryRequest(
      user.cookie,
      beneficiary.id,
      {
        name: "New Landlord",
        category: "family",
        narration: "Updated",
      },
    );
    expect(nameUpdate.status).toBe(200);
    const renamed = (await nameUpdate.json()).data.beneficiary;
    expect(renamed).toMatchObject({
      name: "New Landlord",
      category: "family",
      narration: "Updated",
      bankCode: "058",
      accountNumberMasked: "••••••6789",
    });
    expect(stub.calls.resolveBankAccount).toHaveLength(1);

    const accountUpdate = await patchBeneficiaryRequest(
      user.cookie,
      beneficiary.id,
      { accountNumber: "9876543210" },
    );
    expect(accountUpdate.status).toBe(200);
    const accountChanged = (await accountUpdate.json()).data.beneficiary;
    expect(accountChanged).toMatchObject({
      bankCode: "058",
      accountNumberMasked: "••••••3210",
      accountName: "ADA OBI",
      bankName: "Guaranty Trust Bank",
    });
    expect(stub.calls.resolveBankAccount).toHaveLength(2);
    expect(stub.calls.resolveBankAccount[1]).toEqual({
      currency: "NGN",
      bankCode: "058",
      accountNumber: "9876543210",
    });
    const [accountRow] = await db
      .select()
      .from(schema.beneficiaries)
      .where(eq(schema.beneficiaries.id, beneficiary.id));
    expect(
      revealBeneficiaryAccountNumber(accountRow.accountNumberEncrypted),
    ).toBe("9876543210");

    const bankUpdate = await patchBeneficiaryRequest(
      user.cookie,
      beneficiary.id,
      { bankCode: "035" },
    );
    expect(bankUpdate.status).toBe(200);
    const bankChanged = (await bankUpdate.json()).data.beneficiary;
    expect(bankChanged).toMatchObject({
      bankCode: "035",
      bankName: "Wema Bank",
      accountNumberMasked: "••••••3210",
    });
    expect(stub.calls.resolveBankAccount).toHaveLength(3);
    expect(stub.calls.resolveBankAccount[2]).toEqual({
      currency: "NGN",
      bankCode: "035",
      accountNumber: "9876543210",
    });

    useProvider({
      resolveBankAccount: async (input) => ({
        bankCode: input.bankCode,
        accountNumber: input.accountNumber,
        accountName: "NEW ACCOUNT NAME",
        bankName: "Guaranty Trust Bank",
      }),
    });
    const bothUpdate = await patchBeneficiaryRequest(
      user.cookie,
      beneficiary.id,
      { bankCode: "058", accountNumber: "1111111111" },
    );
    expect(bothUpdate.status).toBe(200);
    expect((await bothUpdate.json()).data.beneficiary).toMatchObject({
      bankCode: "058",
      bankName: "Guaranty Trust Bank",
      accountName: "NEW ACCOUNT NAME",
      accountNumberMasked: "••••••1111",
    });
    expect(stub.calls.resolveBankAccount).toHaveLength(1);

    const cleared = await patchBeneficiaryRequest(
      user.cookie,
      beneficiary.id,
      { narration: "   " },
    );
    expect(cleared.status).toBe(200);
    expect((await cleared.json()).data.beneficiary.narration).toBeNull();

    const empty = await patchBeneficiaryRequest(user.cookie, beneficiary.id, {});
    expect(empty.status).toBe(400);
    expect((await empty.json()).error.code).toBe("VALIDATION_ERROR");

    const invalidAccount = await patchBeneficiaryRequest(
      user.cookie,
      beneficiary.id,
      { accountNumber: "123" },
    );
    expect(invalidAccount.status).toBe(400);
    expect(
      (await invalidAccount.json()).error.fields.accountNumber,
    ).toBeTruthy();
    expect(stub.calls.resolveBankAccount).toHaveLength(1);

    useProvider({
      resolveBankAccount: async () => {
        throw new HePaidError("invalid_recipient", "Invalid recipient", {
          status: 422,
        });
      },
    });
    const rejected = await patchBeneficiaryRequest(
      user.cookie,
      beneficiary.id,
      { accountNumber: "2222222222" },
    );
    expect(rejected.status).toBe(422);
    expect((await rejected.json()).error.code).toBe(
      "ACCOUNT_RESOLUTION_FAILED",
    );
    const [unchanged] = await db
      .select()
      .from(schema.beneficiaries)
      .where(eq(schema.beneficiaries.id, beneficiary.id));
    expect(unchanged.accountNumberMasked).toBe("••••••1111");
    expect(unchanged.accountName).toBe("NEW ACCOUNT NAME");
    expect(
      revealBeneficiaryAccountNumber(unchanged.accountNumberEncrypted),
    ).toBe("1111111111");

    expect(
      (
        await patchBeneficiaryRequest(user.cookie, randomUUID(), {
          name: "Missing",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await patchBeneficiaryRequest(user.cookie, "not-a-uuid", {
          name: "Missing",
        })
      ).status,
    ).toBe(400);
  });

  it("rejects deleting a beneficiary with a linked rule, then soft-deletes and keeps transfer history", async () => {
    const user = await createUser();
    const beneficiary = await createBeneficiary(user.cookie);
    const rule = await insertRule(user.user.id, beneficiary.id);
    const { transfer } = await seedTransferHistory(
      user.user.id,
      beneficiary.id,
      rule.id,
    );

    const blocked = await deleteBeneficiaryRequest(
      user.cookie,
      beneficiary.id,
    );
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).error.code).toBe(
      "BENEFICIARY_HAS_LINKED_RULE",
    );

    await db
      .update(schema.splitRules)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.splitRules.id, rule.id));

    const deleted = await deleteBeneficiaryRequest(
      user.cookie,
      beneficiary.id,
    );
    expect(deleted.status).toBe(200);
    const deletedBody = await deleted.json();
    expect(deletedBody.data.beneficiary.id).toBe(beneficiary.id);
    expect(deletedBody.data.beneficiary.deletedAt).toBeTruthy();

    expect(
      (await getBeneficiaryRequest(user.cookie, beneficiary.id)).status,
    ).toBe(404);
    const list = await listBeneficiariesRequest(user.cookie);
    expect((await list.json()).data.beneficiaries).toHaveLength(0);

    const [row] = await db
      .select()
      .from(schema.beneficiaries)
      .where(eq(schema.beneficiaries.id, beneficiary.id));
    expect(row).toBeTruthy();
    expect(row.deletedAt).not.toBeNull();

    const [keptTransfer] = await db
      .select()
      .from(schema.transfers)
      .where(eq(schema.transfers.id, transfer.id));
    expect(keptTransfer).toBeTruthy();
    expect(keptTransfer.beneficiaryId).toBe(beneficiary.id);

    const [audit] = await db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.entityId, beneficiary.id),
          eq(schema.auditLogs.action, "beneficiary.deleted"),
        ),
      );
    expect(audit).toBeTruthy();

    expect(
      (await deleteBeneficiaryRequest(user.cookie, beneficiary.id)).status,
    ).toBe(404);
  });

  it("returns 400 for invalid beneficiary ids on detail and delete", async () => {
    const user = await createUser();

    const detail = await getBeneficiaryRequest(user.cookie, "invalid-id");
    expect(detail.status).toBe(400);
    expect((await detail.json()).error.fields.beneficiaryId).toBeTruthy();

    const remove = await deleteBeneficiaryRequest(user.cookie, "invalid-id");
    expect(remove.status).toBe(400);
    expect((await remove.json()).error.fields.beneficiaryId).toBeTruthy();
  });
});
