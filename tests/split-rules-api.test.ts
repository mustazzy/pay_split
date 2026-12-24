import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  describe,
  expect,
  it,
} from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  GET as splitRulesGET,
  POST as splitRulesPOST,
} from "@/app/api/v1/split-rules/route";
import {
  DELETE as splitRuleDELETE,
  GET as splitRuleGET,
  PATCH as splitRulePATCH,
} from "@/app/api/v1/split-rules/[id]/route";
import { GET as previewGET } from "@/app/api/v1/split-rules/[id]/preview/route";
import { POST as activatePOST } from "@/app/api/v1/split-rules/[id]/activate/route";
import { POST as pausePOST } from "@/app/api/v1/split-rules/[id]/pause/route";
import { POST as resumePOST } from "@/app/api/v1/split-rules/[id]/resume/route";
import { protectBeneficiaryAccountNumber } from "@/lib/beneficiaries/protection";
import * as schema from "@/lib/db/schema";
import { createTestDb } from "./helpers/db";
import {
  apiRequest,
  registerVerifiedUser,
  type VerifiedUser,
} from "./helpers/auth";

const { db, client } = createTestDb();
const createdUserIds = new Set<string>();

async function createUser(): Promise<VerifiedUser> {
  const user = await registerVerifiedUser(db);
  createdUserIds.add(user.user.id);
  return user;
}

async function approveUser(userId: string): Promise<void> {
  await db
    .insert(schema.userProfiles)
    .values({
      userId,
      countryCode: "NG",
      phone: "08012345678",
      phoneE164: "+2348012345678",
      kycStatus: "approved",
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: schema.userProfiles.userId,
      set: { kycStatus: "approved", updatedAt: new Date() },
    });
}

async function setKycStatus(
  userId: string,
  kycStatus: (typeof schema.kycStatusEnum.enumValues)[number],
): Promise<void> {
  await db
    .update(schema.userProfiles)
    .set({ kycStatus, updatedAt: new Date() })
    .where(eq(schema.userProfiles.userId, userId));
}

async function insertWallet(
  userId: string,
  overrides: Partial<typeof schema.wallets.$inferInsert> = {},
) {
  const [wallet] = await db
    .insert(schema.wallets)
    .values({
      userId,
      name: "Rent",
      category: "rent",
      currency: "NGN",
      ...overrides,
    })
    .returning();
  return wallet;
}

async function insertBeneficiary(
  userId: string,
  overrides: Partial<typeof schema.beneficiaries.$inferInsert> = {},
) {
  const protectedAccount = protectBeneficiaryAccountNumber("0123456789");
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
      narration: "Rent",
      resolvedAt: new Date(),
      ...overrides,
    })
    .returning();
  return beneficiary;
}

function listRulesRequest(cookie?: string, query = "") {
  return splitRulesGET(
    apiRequest(`/api/v1/split-rules${query}`, { cookies: cookie }),
  );
}

function createRuleRequest(cookie: string | undefined, body: unknown) {
  return splitRulesPOST(
    apiRequest("/api/v1/split-rules", {
      method: "POST",
      body,
      cookies: cookie,
    }),
  );
}

function createRuleRawRequest(cookie: string, rawBody: string) {
  return splitRulesPOST(
    apiRequest("/api/v1/split-rules", {
      method: "POST",
      rawBody,
      cookies: cookie,
    }),
  );
}

function getRuleRequest(
  cookie: string | undefined,
  ruleId: string,
  query = "",
) {
  return splitRuleGET(
    apiRequest(`/api/v1/split-rules/${ruleId}${query}`, {
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: ruleId }) },
  );
}

function patchRuleRequest(
  cookie: string | undefined,
  ruleId: string,
  body: unknown,
) {
  return splitRulePATCH(
    apiRequest(`/api/v1/split-rules/${ruleId}`, {
      method: "PATCH",
      body,
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: ruleId }) },
  );
}

function patchRuleRawRequest(cookie: string, ruleId: string, rawBody: string) {
  return splitRulePATCH(
    apiRequest(`/api/v1/split-rules/${ruleId}`, {
      method: "PATCH",
      rawBody,
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: ruleId }) },
  );
}

function deleteRuleRequest(cookie: string | undefined, ruleId: string) {
  return splitRuleDELETE(
    apiRequest(`/api/v1/split-rules/${ruleId}`, {
      method: "DELETE",
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: ruleId }) },
  );
}

function previewRuleRequest(cookie: string | undefined, ruleId: string) {
  return previewGET(
    apiRequest(`/api/v1/split-rules/${ruleId}/preview`, {
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: ruleId }) },
  );
}

function activateRuleRequest(
  cookie: string | undefined,
  ruleId: string,
  body: unknown,
) {
  return activatePOST(
    apiRequest(`/api/v1/split-rules/${ruleId}/activate`, {
      method: "POST",
      body,
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: ruleId }) },
  );
}

function activateRuleRawRequest(
  cookie: string,
  ruleId: string,
  rawBody: string,
) {
  return activatePOST(
    apiRequest(`/api/v1/split-rules/${ruleId}/activate`, {
      method: "POST",
      rawBody,
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: ruleId }) },
  );
}

function pauseRuleRequest(cookie: string | undefined, ruleId: string) {
  return pausePOST(
    apiRequest(`/api/v1/split-rules/${ruleId}/pause`, {
      method: "POST",
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: ruleId }) },
  );
}

function resumeRuleRequest(cookie: string | undefined, ruleId: string) {
  return resumePOST(
    apiRequest(`/api/v1/split-rules/${ruleId}/resume`, {
      method: "POST",
      cookies: cookie,
    }),
    { params: Promise.resolve({ id: ruleId }) },
  );
}

async function createRule(
  cookie: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown> & { id: string }> {
  const response = await createRuleRequest(cookie, body);
  expect(response.status).toBe(201);
  return (await response.json()).data.rule;
}

async function seedExecutionAllocation(
  userId: string,
  ruleId: string,
  options: {
    createdAt?: Date;
    destinationName?: string;
    status?: (typeof schema.allocationStatusEnum.enumValues)[number];
    executionStatus?: (typeof schema.executionStatusEnum.enumValues)[number];
    requestedMinor?: number;
    availableBeforeMinor?: number;
    allocatedMinor?: number;
    skipReason?: string | null;
    reason?: string | null;
    trigger?: (typeof schema.executionTriggerEnum.enumValues)[number];
  } = {},
) {
  const [rule] = await db
    .select()
    .from(schema.splitRules)
    .where(eq(schema.splitRules.id, ruleId));
  if (!rule) throw new Error("Rule fixture missing");

  const createdAt = options.createdAt ?? new Date();
  const [execution] = await db
    .insert(schema.splitExecutions)
    .values({
      userId,
      trigger: options.trigger ?? "manual",
      reference: `exec:rule-api:${randomUUID()}`,
      idempotencyKey: `exec-key:rule-api:${randomUUID()}`,
      sourceAmountMinor: 100_000,
      allocatedWalletMinor:
        options.allocatedMinor === undefined ? 50_000 : options.allocatedMinor,
      status: options.executionStatus ?? "successful",
      completedAt: new Date(createdAt.getTime() + 1_000),
      createdAt,
      updatedAt: createdAt,
    })
    .returning();

  const [allocation] = await db
    .insert(schema.splitAllocations)
    .values({
      executionId: execution.id,
      ruleId,
      idempotencyRef: `alloc:rule-api:${randomUUID()}`,
      ruleName: rule.name,
      destinationType: rule.destinationType,
      destinationId:
        rule.destinationType === "wallet"
          ? (rule.walletId as string)
          : (rule.beneficiaryId as string),
      destinationName: options.destinationName ?? "Rent",
      method: rule.method,
      value: rule.value,
      priority: rule.priority,
      requestedMinor: options.requestedMinor ?? 50_000,
      availableBeforeMinor: options.availableBeforeMinor ?? 100_000,
      allocatedMinor: options.allocatedMinor ?? 50_000,
      status: options.status ?? "succeeded",
      skipReason: options.skipReason ?? null,
      reason: options.reason ?? null,
      createdAt,
      updatedAt: createdAt,
    })
    .returning();

  return { execution, allocation };
}

async function cleanupFixtures() {
  const userIds = [...createdUserIds];
  if (userIds.length === 0) return;

  const triggerTables = [
    "split_allocations",
    "split_executions",
    "split_rules",
    "beneficiaries",
    "wallets",
  ];
  for (const table of triggerTables) {
    await db.execute(
      sql.raw(
        `ALTER TABLE "${table}" DISABLE TRIGGER "${table}_no_hard_delete"`,
      ),
    );
  }

  try {
    const rules = await db
      .select({ id: schema.splitRules.id })
      .from(schema.splitRules)
      .where(inArray(schema.splitRules.userId, userIds));
    const ruleIds = rules.map((rule) => rule.id);
    if (ruleIds.length > 0) {
      await db
        .delete(schema.splitAllocations)
        .where(inArray(schema.splitAllocations.ruleId, ruleIds));
    }
    const executions = await db
      .select({ id: schema.splitExecutions.id })
      .from(schema.splitExecutions)
      .where(inArray(schema.splitExecutions.userId, userIds));
    if (executions.length > 0) {
      await db.delete(schema.splitExecutions).where(
        inArray(
          schema.splitExecutions.id,
          executions.map((execution) => execution.id),
        ),
      );
    }
    await db
      .delete(schema.splitRules)
      .where(inArray(schema.splitRules.userId, userIds));
    await db
      .delete(schema.beneficiaries)
      .where(inArray(schema.beneficiaries.userId, userIds));
    await db
      .delete(schema.wallets)
      .where(inArray(schema.wallets.userId, userIds));
    await db
      .delete(schema.auditLogs)
      .where(inArray(schema.auditLogs.actorId, userIds));
    await db
      .delete(schema.userProfiles)
      .where(inArray(schema.userProfiles.userId, userIds));
    await db.delete(schema.users).where(inArray(schema.users.id, userIds));
  } finally {
    for (const table of [...triggerTables].reverse()) {
      await db.execute(
        sql.raw(
          `ALTER TABLE "${table}" ENABLE TRIGGER "${table}_no_hard_delete"`,
        ),
      );
    }
  }
}

afterEach(async () => {
  await cleanupFixtures();
  createdUserIds.clear();
});

afterAll(async () => {
  await cleanupFixtures();
  await client.end({ timeout: 5 });
});

describe("split rules API", () => {
  it("requires authentication for every split rule endpoint", async () => {
    const id = randomUUID();

    expect((await listRulesRequest()).status).toBe(401);
    expect(
      (
        await createRuleRequest(undefined, {
          name: "Rent rule",
          destinationType: "wallet",
          destinationId: id,
          method: "fixed",
          value: 50_000,
          priority: 1,
        })
      ).status,
    ).toBe(401);
    expect((await getRuleRequest(undefined, id)).status).toBe(401);
    expect(
      (await patchRuleRequest(undefined, id, { name: "New" })).status,
    ).toBe(401);
    expect((await deleteRuleRequest(undefined, id)).status).toBe(401);
    expect((await previewRuleRequest(undefined, id)).status).toBe(401);
    expect(
      (await activateRuleRequest(undefined, id, { confirm: true })).status,
    ).toBe(401);
    expect((await pauseRuleRequest(undefined, id)).status).toBe(401);
    expect((await resumeRuleRequest(undefined, id)).status).toBe(401);
  });

  it("creates draft rules for wallets and beneficiaries without requiring KYC", async () => {
    const user = await createUser();
    const wallet = await insertWallet(user.user.id, {
      name: "Rent wallet",
      category: "rent",
    });
    const beneficiary = await insertBeneficiary(user.user.id, {
      name: "Landlord",
      category: "rent",
    });

    const walletResponse = await createRuleRequest(user.cookie, {
      name: "  Rent rule  ",
      destinationType: "wallet",
      destinationId: wallet.id,
      method: "fixed",
      value: 50_000,
      priority: 1,
      status: "draft",
    });
    expect(walletResponse.status).toBe(201);
    const walletBody = await walletResponse.json();
    const walletRule = walletBody.data.rule;
    expect(walletRule).toMatchObject({
      name: "Rent rule",
      destinationType: "wallet",
      destinationId: wallet.id,
      destination: {
        type: "wallet",
        id: wallet.id,
        name: "Rent wallet",
        category: "rent",
        currency: "NGN",
        bankCode: null,
        bankName: null,
        accountNumberMasked: null,
        accountName: null,
      },
      method: "fixed",
      value: 50_000,
      valueUnit: "minor",
      priority: 1,
      status: "draft",
      activatedAt: null,
      deletedAt: null,
      readiness: {
        ready: false,
        blockers: ["RULE_NOT_ACTIVE", "KYC_NOT_APPROVED"],
      },
      executionHistory: [],
    });
    expect(walletRule.userId).toBeUndefined();

    const beneficiaryResponse = await createRuleRequest(user.cookie, {
      name: "Landlord percentage",
      destinationType: "beneficiary",
      destinationId: beneficiary.id,
      method: "percentage",
      value: 2_500,
      priority: 2,
    });
    expect(beneficiaryResponse.status).toBe(201);
    const beneficiaryRule = (await beneficiaryResponse.json()).data.rule;
    expect(beneficiaryRule).toMatchObject({
      destinationType: "beneficiary",
      destinationId: beneficiary.id,
      destination: {
        type: "beneficiary",
        id: beneficiary.id,
        name: "Landlord",
        category: "rent",
        currency: "NGN",
        bankCode: "058",
        bankName: "Guaranty Trust Bank",
        accountNumberMasked: "••••••6789",
        accountName: "ADA OBI",
      },
      method: "percentage",
      value: 2_500,
      valueUnit: "basis_points",
      priority: 2,
      status: "draft",
    });
    expect(JSON.stringify(beneficiaryRule)).not.toContain("0123456789");

    const rows = await db
      .select()
      .from(schema.splitRules)
      .where(eq(schema.splitRules.userId, user.user.id));
    expect(rows).toHaveLength(2);
    const walletRow = rows.find((row) => row.id === walletRule.id);
    const beneficiaryRow = rows.find((row) => row.id === beneficiaryRule.id);
    expect(walletRow).toMatchObject({
      walletId: wallet.id,
      beneficiaryId: null,
      status: "draft",
      activatedAt: null,
      deletedAt: null,
    });
    expect(beneficiaryRow).toMatchObject({
      walletId: null,
      beneficiaryId: beneficiary.id,
      status: "draft",
    });

    const audits = await db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.actorId, user.user.id),
          eq(schema.auditLogs.action, "split_rule.created"),
        ),
      );
    expect(audits).toHaveLength(2);
  });

  it("rejects invalid creation payloads, invalid values and direct activation bypass", async () => {
    const user = await createUser();
    const wallet = await insertWallet(user.user.id);
    const beneficiary = await insertBeneficiary(user.user.id);

    const valid = {
      name: "Rent rule",
      destinationType: "wallet",
      destinationId: wallet.id,
      method: "fixed",
      value: 50_000,
      priority: 1,
    };

    const cases: Array<{ body: unknown; field: string }> = [
      { body: { ...valid, name: undefined }, field: "name" },
      { body: { ...valid, name: "   " }, field: "name" },
      { body: { ...valid, name: "x".repeat(101) }, field: "name" },
      { body: { ...valid, destinationType: "card" }, field: "destinationType" },
      { body: { ...valid, destinationId: "not-a-uuid" }, field: "destinationId" },
      { body: { ...valid, destinationId: undefined }, field: "destinationId" },
      { body: { ...valid, method: "variable" }, field: "method" },
      { body: { ...valid, value: 0 }, field: "value" },
      { body: { ...valid, value: -1 }, field: "value" },
      { body: { ...valid, value: 1.5 }, field: "value" },
      { body: { ...valid, value: "50000" }, field: "value" },
      {
        body: { ...valid, method: "percentage", value: 10_001 },
        field: "value",
      },
      { body: { ...valid, priority: 0 }, field: "priority" },
      { body: { ...valid, priority: 11 }, field: "priority" },
      { body: { ...valid, priority: 2.5 }, field: "priority" },
      { body: { ...valid, status: "active" }, field: "status" },
    ];

    for (const testCase of cases) {
      const response = await createRuleRequest(user.cookie, testCase.body);
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.code).toBe("VALIDATION_ERROR");
      expect(body.error.fields[testCase.field]).toBeTruthy();
    }

    const malformed = await createRuleRawRequest(user.cookie, "{");
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe("INVALID_JSON");

    const rows = await db
      .select()
      .from(schema.splitRules)
      .where(eq(schema.splitRules.userId, user.user.id));
    expect(rows).toHaveLength(0);

    // Boundary values are accepted: fixed 1 kobo and percentage 100%.
    const fixedMin = await createRuleRequest(user.cookie, {
      ...valid,
      name: "One kobo",
      value: 1,
    });
    expect(fixedMin.status).toBe(201);
    const percentageMax = await createRuleRequest(user.cookie, {
      name: "All salary",
      destinationType: "beneficiary",
      destinationId: beneficiary.id,
      method: "percentage",
      value: 10_000,
      priority: 10,
    });
    expect(percentageMax.status).toBe(201);
  });

  it("rejects missing, deleted and other users' destinations and duplicate live rules", async () => {
    const owner = await createUser();
    const other = await createUser();
    const ownerWallet = await insertWallet(owner.user.id, { name: "Owner" });
    const ownerBeneficiary = await insertBeneficiary(owner.user.id, {
      name: "Owner beneficiary",
    });
    const otherWallet = await insertWallet(other.user.id, { name: "Other" });
    const deletedWallet = await insertWallet(owner.user.id, {
      name: "Deleted",
      deletedAt: new Date(),
    });

    const base = {
      name: "Rent rule",
      destinationType: "wallet",
      method: "fixed",
      value: 50_000,
      priority: 1,
    };

    for (const destinationId of [
      otherWallet.id,
      randomUUID(),
      deletedWallet.id,
    ]) {
      const response = await createRuleRequest(owner.cookie, {
        ...base,
        destinationId,
      });
      expect(response.status).toBe(404);
      const body = await response.json();
      expect(body.error.code).toBe("DESTINATION_NOT_FOUND");
      expect(body.error.fields.destinationId).toBeTruthy();
    }

    const created = await createRule(owner.cookie, {
      ...base,
      destinationId: ownerWallet.id,
    });
    expect(created.status).toBe("draft");

    const duplicateWallet = await createRuleRequest(owner.cookie, {
      ...base,
      name: "Second rent rule",
      destinationId: ownerWallet.id,
    });
    expect(duplicateWallet.status).toBe(409);
    const duplicateWalletBody = await duplicateWallet.json();
    expect(duplicateWalletBody.error.code).toBe(
      "RULE_ALREADY_EXISTS_FOR_DESTINATION",
    );
    expect(duplicateWalletBody.error.fields.destinationId).toBeTruthy();

    const beneficiaryRule = await createRule(owner.cookie, {
      name: "Landlord",
      destinationType: "beneficiary",
      destinationId: ownerBeneficiary.id,
      method: "percentage",
      value: 2_500,
      priority: 2,
    });
    expect(beneficiaryRule.destinationType).toBe("beneficiary");

    const duplicateBeneficiary = await createRuleRequest(owner.cookie, {
      name: "Second landlord",
      destinationType: "beneficiary",
      destinationId: ownerBeneficiary.id,
      method: "fixed",
      value: 10_000,
      priority: 2,
    });
    expect(duplicateBeneficiary.status).toBe(409);
    expect((await duplicateBeneficiary.json()).error.code).toBe(
      "RULE_ALREADY_EXISTS_FOR_DESTINATION",
    );

    const rows = await db
      .select()
      .from(schema.splitRules)
      .where(eq(schema.splitRules.userId, owner.user.id));
    expect(rows).toHaveLength(2);
  });

  it("lists rules in priority order with status filters and hides other users' rules", async () => {
    const owner = await createUser();
    const other = await createUser();
    const walletA = await insertWallet(owner.user.id, { name: "Wallet A" });
    const walletB = await insertWallet(owner.user.id, { name: "Wallet B" });
    const walletC = await insertWallet(owner.user.id, { name: "Wallet C" });
    const walletD = await insertWallet(owner.user.id, { name: "Wallet D" });
    const otherWallet = await insertWallet(other.user.id, { name: "Other" });

    const ruleA = await createRule(owner.cookie, {
      name: "Rule A",
      destinationType: "wallet",
      destinationId: walletA.id,
      method: "fixed",
      value: 30_000,
      priority: 3,
    });
    const ruleB = await createRule(owner.cookie, {
      name: "Rule B",
      destinationType: "wallet",
      destinationId: walletB.id,
      method: "fixed",
      value: 10_000,
      priority: 1,
    });
    const ruleC = await createRule(owner.cookie, {
      name: "Rule C",
      destinationType: "wallet",
      destinationId: walletC.id,
      method: "percentage",
      value: 1_500,
      priority: 1,
    });
    const ruleD = await createRule(owner.cookie, {
      name: "Rule D",
      destinationType: "wallet",
      destinationId: walletD.id,
      method: "fixed",
      value: 5_000,
      priority: 2,
    });
    await createRule(other.cookie, {
      name: "Other rule",
      destinationType: "wallet",
      destinationId: otherWallet.id,
      method: "fixed",
      value: 1_000,
      priority: 1,
    });

    const t1 = new Date("2026-01-01T10:00:00.000Z");
    const t2 = new Date("2026-01-01T11:00:00.000Z");
    const t3 = new Date("2026-01-01T12:00:00.000Z");
    await db
      .update(schema.splitRules)
      .set({ createdAt: t1, updatedAt: t1 })
      .where(eq(schema.splitRules.id, ruleB.id));
    await db
      .update(schema.splitRules)
      .set({ createdAt: t2, updatedAt: t2 })
      .where(eq(schema.splitRules.id, ruleC.id));
    await db
      .update(schema.splitRules)
      .set({ createdAt: t3, updatedAt: t3 })
      .where(eq(schema.splitRules.id, ruleA.id));
    await db
      .update(schema.splitRules)
      .set({ status: "active" })
      .where(eq(schema.splitRules.id, ruleB.id));
    await db
      .update(schema.splitRules)
      .set({ status: "paused" })
      .where(eq(schema.splitRules.id, ruleC.id));
    await db
      .update(schema.splitRules)
      .set({ status: "active" })
      .where(eq(schema.splitRules.id, ruleD.id));

    const removeResponse = await deleteRuleRequest(owner.cookie, ruleD.id);
    expect(removeResponse.status).toBe(200);

    const allResponse = await listRulesRequest(owner.cookie);
    expect(allResponse.status).toBe(200);
    const allRules = (await allResponse.json()).data.rules;
    expect(allRules.map((rule: { id: string }) => rule.id)).toEqual([
      ruleB.id,
      ruleC.id,
      ruleA.id,
    ]);
    expect(allRules[0]).toMatchObject({
      name: "Rule B",
      status: "active",
      destination: { id: walletB.id, name: "Wallet B", type: "wallet" },
    });
    expect(allRules[0].executionHistory).toBeUndefined();

    const activeResponse = await listRulesRequest(owner.cookie, "?status=active");
    expect(activeResponse.status).toBe(200);
    expect(
      (await activeResponse.json()).data.rules.map(
        (rule: { id: string }) => rule.id,
      ),
    ).toEqual([ruleB.id]);

    const pausedResponse = await listRulesRequest(owner.cookie, "?status=paused");
    expect(pausedResponse.status).toBe(200);
    expect(
      (await pausedResponse.json()).data.rules.map(
        (rule: { id: string }) => rule.id,
      ),
    ).toEqual([ruleC.id]);

    const draftResponse = await listRulesRequest(owner.cookie, "?status=draft");
    expect(draftResponse.status).toBe(200);
    expect(
      (await draftResponse.json()).data.rules.map(
        (rule: { id: string }) => rule.id,
      ),
    ).toEqual([ruleA.id]);

    const invalidFilter = await listRulesRequest(owner.cookie, "?status=deleted");
    expect(invalidFilter.status).toBe(400);
    expect((await invalidFilter.json()).error.fields.status).toBeTruthy();

    const otherResponse = await listRulesRequest(other.cookie);
    const otherRules = (await otherResponse.json()).data.rules;
    expect(otherRules).toHaveLength(1);
    expect(otherRules[0].name).toBe("Other rule");
  });

  it("returns detail with configuration, readiness and execution history", async () => {
    const user = await createUser();
    const other = await createUser();
    await approveUser(user.user.id);
    const wallet = await insertWallet(user.user.id, { name: "Rent wallet" });
    const rule = await createRule(user.cookie, {
      name: "Rent rule",
      destinationType: "wallet",
      destinationId: wallet.id,
      method: "fixed",
      value: 50_000,
      priority: 1,
    });
    const activated = await activateRuleRequest(user.cookie, rule.id, {
      confirm: true,
    });
    expect(activated.status).toBe(200);

    const older = new Date("2026-02-01T10:00:00.000Z");
    const newer = new Date("2026-02-02T10:00:00.000Z");
    const { execution: oldExecution, allocation: oldAllocation } =
      await seedExecutionAllocation(user.user.id, rule.id, {
        createdAt: older,
        destinationName: "Rent wallet",
      });
    const { execution: newExecution, allocation: newAllocation } =
      await seedExecutionAllocation(user.user.id, rule.id, {
        createdAt: newer,
        destinationName: "Rent wallet",
        status: "skipped",
        executionStatus: "failed",
        requestedMinor: 60_000,
        availableBeforeMinor: 40_000,
        allocatedMinor: 0,
        skipReason: "insufficient_funds",
        reason: "Not enough available salary",
      });

    const response = await getRuleRequest(user.cookie, rule.id);
    expect(response.status).toBe(200);
    const detail = (await response.json()).data.rule;
    expect(detail).toMatchObject({
      id: rule.id,
      name: "Rent rule",
      destinationType: "wallet",
      destinationId: wallet.id,
      destination: { id: wallet.id, name: "Rent wallet", type: "wallet" },
      method: "fixed",
      value: 50_000,
      valueUnit: "minor",
      priority: 1,
      status: "active",
      readiness: { ready: true, blockers: [] },
    });
    expect(detail.activatedAt).toBeTruthy();
    expect(detail.executionHistory).toHaveLength(2);
    expect(detail.executionHistory[0]).toMatchObject({
      id: newAllocation.id,
      executionId: newExecution.id,
      executionReference: newExecution.reference,
      trigger: "manual",
      executionStatus: "failed",
      executionCreatedAt: newer.toISOString(),
      ruleName: "Rent rule",
      destinationType: "wallet",
      destinationId: wallet.id,
      destinationName: "Rent wallet",
      method: "fixed",
      value: 50_000,
      priority: 1,
      requestedMinor: 60_000,
      availableBeforeMinor: 40_000,
      allocatedMinor: 0,
      status: "skipped",
      skipReason: "insufficient_funds",
      reason: "Not enough available salary",
    });
    expect(detail.executionHistory[1]).toMatchObject({
      id: oldAllocation.id,
      executionId: oldExecution.id,
      status: "succeeded",
      allocatedMinor: 50_000,
    });

    const limited = await getRuleRequest(user.cookie, rule.id, "?historyLimit=1");
    expect(limited.status).toBe(200);
    expect(
      (await limited.json()).data.rule.executionHistory,
    ).toHaveLength(1);

    const clamped = await getRuleRequest(user.cookie, rule.id, "?historyLimit=0");
    expect(clamped.status).toBe(200);
    expect(
      (await clamped.json()).data.rule.executionHistory,
    ).toHaveLength(1);

    expect((await getRuleRequest(other.cookie, rule.id)).status).toBe(404);
    expect(
      (await getRuleRequest(user.cookie, randomUUID())).status,
    ).toBe(404);
    const invalidId = await getRuleRequest(user.cookie, "invalid-id");
    expect(invalidId.status).toBe(400);
    expect((await invalidId.json()).error.fields.ruleId).toBeTruthy();
  });

  it("edits fields, priority and destination while validating effective values and duplicates", async () => {
    const user = await createUser();
    const other = await createUser();
    const wallet1 = await insertWallet(user.user.id, { name: "Wallet 1" });
    const wallet2 = await insertWallet(user.user.id, { name: "Wallet 2" });
    const wallet3 = await insertWallet(user.user.id, { name: "Wallet 3" });
    const beneficiary = await insertBeneficiary(user.user.id, {
      name: "Landlord",
    });
    const otherWallet = await insertWallet(other.user.id, { name: "Other" });

    const rule = await createRule(user.cookie, {
      name: "Original",
      destinationType: "wallet",
      destinationId: wallet1.id,
      method: "fixed",
      value: 50_000,
      priority: 5,
    });

    const rename = await patchRuleRequest(user.cookie, rule.id, {
      name: "  Updated  ",
      priority: 2,
    });
    expect(rename.status).toBe(200);
    expect((await rename.json()).data.rule).toMatchObject({
      name: "Updated",
      priority: 2,
      status: "draft",
      activatedAt: null,
    });

    const percentage = await patchRuleRequest(user.cookie, rule.id, {
      method: "percentage",
      value: 2_500,
    });
    expect(percentage.status).toBe(200);
    expect((await percentage.json()).data.rule).toMatchObject({
      method: "percentage",
      value: 2_500,
      valueUnit: "basis_points",
    });

    const toFixed = await patchRuleRequest(user.cookie, rule.id, {
      method: "fixed",
      value: 50_000,
    });
    expect(toFixed.status).toBe(200);
    expect((await toFixed.json()).data.rule).toMatchObject({
      method: "fixed",
      value: 50_000,
      valueUnit: "minor",
    });

    const invalidSwitch = await patchRuleRequest(user.cookie, rule.id, {
      method: "percentage",
    });
    expect(invalidSwitch.status).toBe(400);
    expect((await invalidSwitch.json()).error.fields.value).toBeTruthy();
    const [unchangedAfterSwitch] = await db
      .select()
      .from(schema.splitRules)
      .where(eq(schema.splitRules.id, rule.id));
    expect(unchangedAfterSwitch).toMatchObject({
      method: "fixed",
      value: 50_000,
      priority: 2,
    });

    const invalidPercentage = await patchRuleRequest(user.cookie, rule.id, {
      method: "percentage",
      value: 10_001,
    });
    expect(invalidPercentage.status).toBe(400);
    expect(
      (await invalidPercentage.json()).error.fields.value,
    ).toBeTruthy();

    const invalidPriority = await patchRuleRequest(user.cookie, rule.id, {
      priority: 11,
    });
    expect(invalidPriority.status).toBe(400);
    expect(
      (await invalidPriority.json()).error.fields.priority,
    ).toBeTruthy();

    const changedDestination = await patchRuleRequest(user.cookie, rule.id, {
      destinationType: "wallet",
      destinationId: wallet2.id,
    });
    expect(changedDestination.status).toBe(200);
    expect((await changedDestination.json()).data.rule).toMatchObject({
      destinationType: "wallet",
      destinationId: wallet2.id,
      destination: { id: wallet2.id, name: "Wallet 2" },
    });
    const [movedRow] = await db
      .select()
      .from(schema.splitRules)
      .where(eq(schema.splitRules.id, rule.id));
    expect(movedRow.walletId).toBe(wallet2.id);
    expect(movedRow.beneficiaryId).toBeNull();

    const otherRule = await createRule(user.cookie, {
      name: "Wallet 3 rule",
      destinationType: "wallet",
      destinationId: wallet3.id,
      method: "fixed",
      value: 10_000,
      priority: 3,
    });
    const duplicateMove = await patchRuleRequest(user.cookie, rule.id, {
      destinationType: "wallet",
      destinationId: wallet3.id,
    });
    expect(duplicateMove.status).toBe(409);
    expect((await duplicateMove.json()).error.code).toBe(
      "RULE_ALREADY_EXISTS_FOR_DESTINATION",
    );
    const [stillOnWallet2] = await db
      .select()
      .from(schema.splitRules)
      .where(eq(schema.splitRules.id, rule.id));
    expect(stillOnWallet2.walletId).toBe(wallet2.id);
    expect(otherRule.id).not.toBe(rule.id);

    const partialDestination = await patchRuleRequest(user.cookie, rule.id, {
      destinationType: "beneficiary",
    });
    expect(partialDestination.status).toBe(400);
    expect(
      (await partialDestination.json()).error.fields.destinationId,
    ).toBeTruthy();

    const beneficiaryMove = await patchRuleRequest(user.cookie, rule.id, {
      destinationType: "beneficiary",
      destinationId: beneficiary.id,
    });
    expect(beneficiaryMove.status).toBe(200);
    expect((await beneficiaryMove.json()).data.rule).toMatchObject({
      destinationType: "beneficiary",
      destinationId: beneficiary.id,
      destination: {
        id: beneficiary.id,
        name: "Landlord",
        accountNumberMasked: "••••••6789",
      },
    });
    const [beneficiaryRow] = await db
      .select()
      .from(schema.splitRules)
      .where(eq(schema.splitRules.id, rule.id));
    expect(beneficiaryRow.walletId).toBeNull();
    expect(beneficiaryRow.beneficiaryId).toBe(beneficiary.id);

    const missingDestination = await patchRuleRequest(user.cookie, rule.id, {
      destinationType: "wallet",
      destinationId: otherWallet.id,
    });
    expect(missingDestination.status).toBe(404);
    expect((await missingDestination.json()).error.code).toBe(
      "DESTINATION_NOT_FOUND",
    );

    const empty = await patchRuleRequest(user.cookie, rule.id, {});
    expect(empty.status).toBe(400);
    expect((await empty.json()).error.fields.form).toBeTruthy();

    const statusOnly = await patchRuleRequest(user.cookie, rule.id, {
      status: "active",
    });
    expect(statusOnly.status).toBe(400);

    const malformed = await patchRuleRawRequest(user.cookie, rule.id, "{");
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe("INVALID_JSON");

    expect(
      (await patchRuleRequest(other.cookie, rule.id, { name: "Hijacked" }))
        .status,
    ).toBe(404);
    expect(
      (await patchRuleRequest(user.cookie, "invalid-id", { name: "New" }))
        .status,
    ).toBe(400);
    expect(
      (
        await patchRuleRequest(user.cookie, randomUUID(), {
          name: "Missing",
        })
      ).status,
    ).toBe(404);
  });

  it("runs the preview and explicitly confirmed activation flow with KYC gating and transitions", async () => {
    const user = await createUser();
    const other = await createUser();
    const wallet = await insertWallet(user.user.id, { name: "Rent wallet" });
    const rule = await createRule(user.cookie, {
      name: "Rent rule",
      destinationType: "wallet",
      destinationId: wallet.id,
      method: "percentage",
      value: 2_500,
      priority: 1,
    });

    const previewBeforeKyc = await previewRuleRequest(user.cookie, rule.id);
    expect(previewBeforeKyc.status).toBe(200);
    const previewBody = (await previewBeforeKyc.json()).data.preview;
    expect(previewBody).toMatchObject({
      rule: {
        id: rule.id,
        status: "draft",
        readiness: {
          ready: false,
          blockers: ["RULE_NOT_ACTIVE", "KYC_NOT_APPROVED"],
        },
      },
      review: {
        ruleName: "Rent rule",
        destination: {
          type: "wallet",
          id: wallet.id,
          name: "Rent wallet",
        },
        category: "rent",
        allocationMethod: "percentage",
        allocationValue: 2_500,
        valueUnit: "basis_points",
        priority: 1,
      },
      activation: {
        canActivate: false,
        requiresConfirmation: true,
        status: "draft",
        blockers: ["KYC_NOT_APPROVED"],
        kycStatus: "not_started",
      },
    });
    expect(previewBody.activation.message).toContain("Verify your identity");
    expect(previewBody.activation.nextStep).toBeTruthy();

    const noConfirm = await activateRuleRequest(user.cookie, rule.id, {});
    expect(noConfirm.status).toBe(400);
    expect((await noConfirm.json()).error.fields.confirm).toBeTruthy();

    const falseConfirm = await activateRuleRequest(user.cookie, rule.id, {
      confirm: false,
    });
    expect(falseConfirm.status).toBe(400);

    const malformed = await activateRuleRawRequest(user.cookie, rule.id, "{");
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe("INVALID_JSON");

    const blocked = await activateRuleRequest(user.cookie, rule.id, {
      confirm: true,
    });
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).error.code).toBe("KYC_NOT_APPROVED");
    const [stillDraft] = await db
      .select()
      .from(schema.splitRules)
      .where(eq(schema.splitRules.id, rule.id));
    expect(stillDraft.status).toBe("draft");
    expect(stillDraft.activatedAt).toBeNull();

    await approveUser(user.user.id);
    const previewAfterKyc = await previewRuleRequest(user.cookie, rule.id);
    expect(previewAfterKyc.status).toBe(200);
    expect((await previewAfterKyc.json()).data.preview.activation).toMatchObject(
      {
        canActivate: true,
        blockers: [],
        kycStatus: "approved",
        message: null,
      },
    );

    const activated = await activateRuleRequest(user.cookie, rule.id, {
      confirm: true,
    });
    expect(activated.status).toBe(200);
    const activatedRule = (await activated.json()).data.rule;
    expect(activatedRule).toMatchObject({
      status: "active",
      readiness: { ready: true, blockers: [] },
    });
    expect(activatedRule.activatedAt).toBeTruthy();

    const { allocation: activatedAllocation } = await seedExecutionAllocation(
      user.user.id,
      rule.id,
      { destinationName: "Rent wallet" },
    );

    const reactivate = await activateRuleRequest(user.cookie, rule.id, {
      confirm: true,
    });
    expect(reactivate.status).toBe(409);
    expect((await reactivate.json()).error.code).toBe("INVALID_RULE_STATUS");

    const paused = await pauseRuleRequest(user.cookie, rule.id);
    expect(paused.status).toBe(200);
    expect((await paused.json()).data.rule).toMatchObject({
      status: "paused",
      activatedAt: activatedRule.activatedAt,
      readiness: {
        ready: false,
        blockers: ["RULE_NOT_ACTIVE"],
      },
    });

    const pauseAgain = await pauseRuleRequest(user.cookie, rule.id);
    expect(pauseAgain.status).toBe(409);
    expect((await pauseAgain.json()).error.code).toBe("INVALID_RULE_STATUS");

    const previewPaused = await previewRuleRequest(user.cookie, rule.id);
    const pausedPreview = (await previewPaused.json()).data.preview;
    expect(pausedPreview.activation).toMatchObject({
      canActivate: false,
      blockers: ["RULE_NOT_DRAFT"],
      status: "paused",
    });
    expect(pausedPreview.activation.message).toContain("paused");

    await setKycStatus(user.user.id, "pending_review");
    const resumeBlocked = await resumeRuleRequest(user.cookie, rule.id);
    expect(resumeBlocked.status).toBe(403);
    expect((await resumeBlocked.json()).error.code).toBe("KYC_NOT_APPROVED");
    const [stillPaused] = await db
      .select()
      .from(schema.splitRules)
      .where(eq(schema.splitRules.id, rule.id));
    expect(stillPaused.status).toBe("paused");

    await setKycStatus(user.user.id, "approved");
    const resumed = await resumeRuleRequest(user.cookie, rule.id);
    expect(resumed.status).toBe(200);
    const resumedRule = (await resumed.json()).data.rule;
    expect(resumedRule).toMatchObject({
      status: "active",
      activatedAt: activatedRule.activatedAt,
      readiness: { ready: true, blockers: [] },
    });
    expect(resumedRule.executionHistory).toHaveLength(1);
    expect(resumedRule.executionHistory[0].id).toBe(activatedAllocation.id);

    const resumeAgain = await resumeRuleRequest(user.cookie, rule.id);
    expect(resumeAgain.status).toBe(409);
    expect((await resumeAgain.json()).error.code).toBe("INVALID_RULE_STATUS");

    // Other users cannot preview or transition the rule; invalid/missing ids
    // return the same validation/not-found shapes as the rest of the API.
    expect((await previewRuleRequest(other.cookie, rule.id)).status).toBe(404);
    expect(
      (
        await activateRuleRequest(other.cookie, rule.id, {
          confirm: true,
        })
      ).status,
    ).toBe(404);
    expect((await pauseRuleRequest(other.cookie, rule.id)).status).toBe(404);
    expect((await resumeRuleRequest(other.cookie, rule.id)).status).toBe(404);

    for (const response of [
      await previewRuleRequest(user.cookie, "invalid-id"),
      await activateRuleRequest(user.cookie, "invalid-id", { confirm: true }),
      await pauseRuleRequest(user.cookie, "invalid-id"),
      await resumeRuleRequest(user.cookie, "invalid-id"),
    ]) {
      expect(response.status).toBe(400);
      expect((await response.json()).error.fields.ruleId).toBeTruthy();
    }

    expect(
      (await previewRuleRequest(user.cookie, randomUUID())).status,
    ).toBe(404);
    expect(
      (
        await activateRuleRequest(user.cookie, randomUUID(), {
          confirm: true,
        })
      ).status,
    ).toBe(404);
    expect((await pauseRuleRequest(user.cookie, randomUUID())).status).toBe(404);
    expect((await resumeRuleRequest(user.cookie, randomUUID())).status).toBe(404);
  });

  it("soft-deletes rules, keeps history, frees the destination and audits the deletion", async () => {
    const user = await createUser();
    const other = await createUser();
    await approveUser(user.user.id);
    const wallet = await insertWallet(user.user.id, { name: "Rent wallet" });
    const rule = await createRule(user.cookie, {
      name: "Rent rule",
      destinationType: "wallet",
      destinationId: wallet.id,
      method: "fixed",
      value: 50_000,
      priority: 1,
    });
    const activated = await activateRuleRequest(user.cookie, rule.id, {
      confirm: true,
    });
    expect(activated.status).toBe(200);
    const { execution, allocation } = await seedExecutionAllocation(
      user.user.id,
      rule.id,
      { destinationName: "Rent wallet" },
    );

    expect((await deleteRuleRequest(other.cookie, rule.id)).status).toBe(404);

    const deletedResponse = await deleteRuleRequest(user.cookie, rule.id);
    expect(deletedResponse.status).toBe(200);
    const deleted = (await deletedResponse.json()).data.rule;
    expect(deleted.id).toBe(rule.id);
    expect(deleted.deletedAt).toBeTruthy();

    const [deletedRow] = await db
      .select()
      .from(schema.splitRules)
      .where(eq(schema.splitRules.id, rule.id));
    expect(deletedRow).toBeTruthy();
    expect(deletedRow.deletedAt).not.toBeNull();
    expect(deletedRow.status).toBe("active");

    expect((await getRuleRequest(user.cookie, rule.id)).status).toBe(404);
    expect((await listRulesRequest(user.cookie)).status).toBe(200);
    expect(
      (await (await listRulesRequest(user.cookie)).json()).data.rules,
    ).toHaveLength(0);
    expect((await deleteRuleRequest(user.cookie, rule.id)).status).toBe(404);
    expect((await previewRuleRequest(user.cookie, rule.id)).status).toBe(404);

    const [keptAllocation] = await db
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.id, allocation.id));
    const [keptExecution] = await db
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.id, execution.id));
    expect(keptAllocation).toBeTruthy();
    expect(keptAllocation.ruleId).toBe(rule.id);
    expect(keptExecution).toBeTruthy();

    const [audit] = await db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.entityId, rule.id),
          eq(schema.auditLogs.action, "split_rule.deleted"),
        ),
      );
    expect(audit).toBeTruthy();

    const replacement = await createRuleRequest(user.cookie, {
      name: "Replacement rent rule",
      destinationType: "wallet",
      destinationId: wallet.id,
      method: "fixed",
      value: 25_000,
      priority: 1,
    });
    expect(replacement.status).toBe(201);
    const replacementRule = (await replacement.json()).data.rule;
    expect(replacementRule.id).not.toBe(rule.id);
    expect(replacementRule.destinationId).toBe(wallet.id);

    const rows = await db
      .select()
      .from(schema.splitRules)
      .where(eq(schema.splitRules.userId, user.user.id));
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.deletedAt === null)).toHaveLength(1);
  });
});
