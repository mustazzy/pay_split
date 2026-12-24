import { afterAll, afterEach, describe, expect, it } from "vitest";
import { eq, inArray, or, sql } from "drizzle-orm";
import {
  GET as expectedSalaryGET,
  PATCH as expectedSalaryPATCH,
} from "@/app/api/v1/profile/expected-salary-date/route";
import { PATCH as profilePATCH } from "@/app/api/v1/profile/route";
import * as schema from "@/lib/db/schema";
import { computeNextExpectedSalaryDate } from "@/lib/profile/expected-salary";
import { createTestDb } from "./helpers/db";
import {
  apiRequest,
  registerVerifiedUser,
  type VerifiedUser,
} from "./helpers/auth";

const { db, client } = createTestDb();
const createdUserIds = new Set<string>();

function getExpectedSalaryDate(cookie?: string) {
  return expectedSalaryGET(
    apiRequest("/api/v1/profile/expected-salary-date", { cookies: cookie }),
  );
}

function patchExpectedSalaryDate(
  cookie: string | undefined,
  body: unknown,
  extra: { rawBody?: string } = {},
) {
  return expectedSalaryPATCH(
    apiRequest("/api/v1/profile/expected-salary-date", {
      method: "PATCH",
      body: extra.rawBody !== undefined ? undefined : body,
      rawBody: extra.rawBody,
      cookies: cookie,
    }),
  );
}

function patchProfile(cookie: string | undefined, body: unknown) {
  return profilePATCH(
    apiRequest("/api/v1/profile", {
      method: "PATCH",
      body,
      cookies: cookie,
    }),
  );
}

async function createUser(): Promise<VerifiedUser> {
  const user = await registerVerifiedUser(db);
  createdUserIds.add(user.user.id);
  return user;
}

function expectedDateCandidates(
  day: number,
  before: Date,
  after: Date,
): Set<string> {
  return new Set([
    computeNextExpectedSalaryDate(day, before),
    computeNextExpectedSalaryDate(day, after),
  ]);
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
    "transfers",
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
    const executions = await db
      .select({ id: schema.splitExecutions.id })
      .from(schema.splitExecutions)
      .where(inArray(schema.splitExecutions.userId, userIds));
    const executionIds = executions.map((execution) => execution.id);

    const allocationFilters = [];
    if (ruleIds.length > 0) {
      allocationFilters.push(inArray(schema.splitAllocations.ruleId, ruleIds));
    }
    if (executionIds.length > 0) {
      allocationFilters.push(
        inArray(schema.splitAllocations.executionId, executionIds),
      );
    }
    if (allocationFilters.length > 0) {
      await db
        .delete(schema.splitAllocations)
        .where(or(...allocationFilters));
    }
    if (executionIds.length > 0) {
      await db
        .delete(schema.splitExecutions)
        .where(inArray(schema.splitExecutions.id, executionIds));
    }
    if (ruleIds.length > 0) {
      await db
        .delete(schema.splitRules)
        .where(inArray(schema.splitRules.id, ruleIds));
    }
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

describe("computeNextExpectedSalaryDate", () => {
  it("clamps expected days to the last day of 28, 29, 30 and 31-day months", () => {
    const cases: Array<{ now: string; day: number; expected: string }> = [
      // February has 28 days in a non-leap year.
      { now: "2025-02-01T09:00:00.000Z", day: 31, expected: "2025-02-28" },
      { now: "2025-02-01T09:00:00.000Z", day: 30, expected: "2025-02-28" },
      { now: "2025-02-01T09:00:00.000Z", day: 29, expected: "2025-02-28" },
      { now: "2025-02-01T09:00:00.000Z", day: 28, expected: "2025-02-28" },
      // February has 29 days in a leap year.
      { now: "2024-02-01T09:00:00.000Z", day: 31, expected: "2024-02-29" },
      { now: "2024-02-01T09:00:00.000Z", day: 30, expected: "2024-02-29" },
      { now: "2024-02-01T09:00:00.000Z", day: 29, expected: "2024-02-29" },
      // April has 30 days.
      { now: "2025-04-01T09:00:00.000Z", day: 31, expected: "2025-04-30" },
      { now: "2025-04-01T09:00:00.000Z", day: 30, expected: "2025-04-30" },
      // January has 31 days.
      { now: "2025-01-01T09:00:00.000Z", day: 31, expected: "2025-01-31" },
      { now: "2025-01-01T09:00:00.000Z", day: 1, expected: "2025-01-01" },
    ];

    for (const testCase of cases) {
      expect(
        computeNextExpectedSalaryDate(
          testCase.day,
          new Date(testCase.now),
        ),
      ).toBe(testCase.expected);
    }
  });

  it("moves to the next month after the clamped date, including year rollover", () => {
    const cases: Array<{ now: string; day: number; expected: string }> = [
      // On the clamped payday itself, today is still the expected date.
      { now: "2025-02-28T09:00:00.000Z", day: 31, expected: "2025-02-28" },
      { now: "2025-02-28T09:00:00.000Z", day: 29, expected: "2025-02-28" },
      { now: "2025-01-31T09:00:00.000Z", day: 31, expected: "2025-01-31" },
      // The day after the clamped payday moves to the next month.
      { now: "2025-03-01T09:00:00.000Z", day: 31, expected: "2025-03-31" },
      { now: "2025-05-01T09:00:00.000Z", day: 31, expected: "2025-05-31" },
      { now: "2025-01-31T09:00:00.000Z", day: 15, expected: "2025-02-15" },
      { now: "2025-04-30T09:00:00.000Z", day: 15, expected: "2025-05-15" },
      // December rolls over into January of the next year.
      { now: "2025-12-31T09:00:00.000Z", day: 31, expected: "2025-12-31" },
      { now: "2025-12-31T09:00:00.000Z", day: 15, expected: "2026-01-15" },
      { now: "2026-01-01T09:00:00.000Z", day: 31, expected: "2026-01-31" },
    ];

    for (const testCase of cases) {
      expect(
        computeNextExpectedSalaryDate(
          testCase.day,
          new Date(testCase.now),
        ),
      ).toBe(testCase.expected);
    }
  });

  it("uses the Africa/Lagos calendar date at the UTC day boundary", () => {
    // 23:30 UTC on 31 Dec is already 00:30 on 1 Jan in Lagos (UTC+1).
    expect(
      computeNextExpectedSalaryDate(
        31,
        new Date("2025-12-31T23:30:00.000Z"),
      ),
    ).toBe("2026-01-31");
    expect(
      computeNextExpectedSalaryDate(
        1,
        new Date("2025-12-31T23:30:00.000Z"),
      ),
    ).toBe("2026-01-01");
    // 22:59 UTC on 31 Dec is still 23:59 on 31 Dec in Lagos.
    expect(
      computeNextExpectedSalaryDate(
        31,
        new Date("2025-12-31T22:59:00.000Z"),
      ),
    ).toBe("2025-12-31");
  });

  it("rejects days outside 1–31 and non-integer values", () => {
    for (const invalid of [0, 32, -1, 1.5, Number.NaN, Infinity]) {
      expect(() =>
        computeNextExpectedSalaryDate(invalid, new Date("2025-01-01T09:00:00Z")),
      ).toThrow(RangeError);
    }
  });
});

describe("expected salary date API", () => {
  it("requires authentication for reads and writes", async () => {
    expect((await getExpectedSalaryDate()).status).toBe(401);
    expect(
      (
        await patchExpectedSalaryDate(undefined, {
          expectedSalaryDay: 25,
        })
      ).status,
    ).toBe(401);
  });

  it("returns null date fields before an expected salary day is saved", async () => {
    const user = await createUser();

    const response = await getExpectedSalaryDate(user.cookie);
    expect(response.status).toBe(200);
    expect((await response.json()).data.profile).toMatchObject({
      expectedSalaryDay: null,
      nextExpectedSalaryDate: null,
      kycStatus: "not_started",
      complete: false,
    });
  });

  it("saves, reads, edits and clears the expected salary day with audit logs", async () => {
    const user = await createUser();
    const other = await createUser();

    const beforeSave = new Date();
    const save = await patchExpectedSalaryDate(user.cookie, {
      expectedSalaryDay: 31,
    });
    const afterSave = new Date();
    expect(save.status).toBe(200);
    const saved = (await save.json()).data.profile;
    expect(saved).toMatchObject({
      expectedSalaryDay: 31,
      kycStatus: "not_started",
    });
    expect(
      expectedDateCandidates(31, beforeSave, afterSave).has(
        saved.nextExpectedSalaryDate,
      ),
    ).toBe(true);
    expect(saved.nextExpectedSalaryDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const [savedRow] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(savedRow).toMatchObject({
      expectedSalaryDay: 31,
      kycStatus: "not_started",
    });

    const read = await getExpectedSalaryDate(user.cookie);
    expect(read.status).toBe(200);
    expect((await read.json()).data.profile).toMatchObject({
      expectedSalaryDay: 31,
      nextExpectedSalaryDate: saved.nextExpectedSalaryDate,
    });

    const beforeEdit = new Date();
    const edit = await patchExpectedSalaryDate(user.cookie, {
      expectedSalaryDay: 15,
    });
    const afterEdit = new Date();
    expect(edit.status).toBe(200);
    const edited = (await edit.json()).data.profile;
    expect(edited.expectedSalaryDay).toBe(15);
    expect(
      expectedDateCandidates(15, beforeEdit, afterEdit).has(
        edited.nextExpectedSalaryDate,
      ),
    ).toBe(true);

    // Another user's profile remains untouched and can be set independently.
    const otherBefore = await getExpectedSalaryDate(other.cookie);
    expect((await otherBefore.json()).data.profile).toMatchObject({
      expectedSalaryDay: null,
      nextExpectedSalaryDate: null,
    });
    const otherSave = await patchExpectedSalaryDate(other.cookie, {
      expectedSalaryDay: 28,
    });
    expect(otherSave.status).toBe(200);
    expect((await otherSave.json()).data.profile.expectedSalaryDay).toBe(28);

    const mine = await getExpectedSalaryDate(user.cookie);
    expect((await mine.json()).data.profile.expectedSalaryDay).toBe(15);

    const clear = await patchExpectedSalaryDate(user.cookie, {
      expectedSalaryDay: null,
    });
    expect(clear.status).toBe(200);
    expect((await clear.json()).data.profile).toMatchObject({
      expectedSalaryDay: null,
      nextExpectedSalaryDate: null,
    });
    const [clearedRow] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(clearedRow.expectedSalaryDay).toBeNull();

    const audits = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.actorId, user.user.id));
    const expectedSalaryAudits = audits.filter(
      (audit) => audit.action === "profile.expected_salary_day_updated",
    );
    expect(expectedSalaryAudits).toHaveLength(3);
    expect(expectedSalaryAudits.map((audit) => audit.metadata)).toEqual([
      { expectedSalaryDay: 31 },
      { expectedSalaryDay: 15 },
      { expectedSalaryDay: null },
    ]);
  });

  it("rejects invalid payloads and days outside 1–31 without saving anything", async () => {
    const user = await createUser();

    const missing = await patchExpectedSalaryDate(user.cookie, {});
    expect(missing.status).toBe(400);
    const missingBody = await missing.json();
    expect(missingBody.error.code).toBe("VALIDATION_ERROR");
    expect(missingBody.error.fields.expectedSalaryDay).toBeTruthy();

    for (const invalid of [0, 32, -1, 2.5, "15", true]) {
      const response = await patchExpectedSalaryDate(user.cookie, {
        expectedSalaryDay: invalid,
      });
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.code).toBe("VALIDATION_ERROR");
      expect(body.error.fields.expectedSalaryDay).toBeTruthy();
    }

    const malformed = await patchExpectedSalaryDate(
      user.cookie,
      undefined,
      { rawBody: "{" },
    );
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe("INVALID_JSON");

    const rows = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(rows).toHaveLength(0);
  });

  it("also supports expected salary day through the profile settings API", async () => {
    const user = await createUser();

    const beforeSave = new Date();
    const save = await patchProfile(user.cookie, {
      countryCode: "NG",
      phone: "08012345678",
      expectedSalaryDay: 31,
    });
    const afterSave = new Date();
    expect(save.status).toBe(200);
    const saved = (await save.json()).data.profile;
    expect(saved).toMatchObject({
      countryCode: "NG",
      expectedSalaryDay: 31,
      complete: true,
    });
    expect(
      expectedDateCandidates(31, beforeSave, afterSave).has(
        saved.nextExpectedSalaryDate,
      ),
    ).toBe(true);

    // Updating other profile fields without the day preserves it.
    const preserve = await patchProfile(user.cookie, {
      countryCode: "NG",
      phone: "08012345678",
    });
    expect(preserve.status).toBe(200);
    const preserved = (await preserve.json()).data.profile;
    expect(preserved.expectedSalaryDay).toBe(31);
    expect(preserved.nextExpectedSalaryDate).toBe(saved.nextExpectedSalaryDate);

    const invalidZero = await patchProfile(user.cookie, {
      countryCode: "NG",
      phone: "08012345678",
      expectedSalaryDay: 0,
    });
    expect(invalidZero.status).toBe(400);
    expect(
      (await invalidZero.json()).error.fields.expectedSalaryDay,
    ).toBeTruthy();

    const invalidHigh = await patchProfile(user.cookie, {
      countryCode: "NG",
      phone: "08012345678",
      expectedSalaryDay: 32,
    });
    expect(invalidHigh.status).toBe(400);
    expect(
      (await invalidHigh.json()).error.fields.expectedSalaryDay,
    ).toBeTruthy();

    const [rowAfterInvalid] = await db
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, user.user.id));
    expect(rowAfterInvalid.expectedSalaryDay).toBe(31);

    const clear = await patchProfile(user.cookie, {
      countryCode: "NG",
      phone: "08012345678",
      expectedSalaryDay: null,
    });
    expect(clear.status).toBe(200);
    expect((await clear.json()).data.profile).toMatchObject({
      expectedSalaryDay: null,
      nextExpectedSalaryDate: null,
    });
  });

  it("never triggers a split execution, salary payment or ledger movement", async () => {
    const user = await createUser();
    await db
      .insert(schema.userProfiles)
      .values({
        userId: user.user.id,
        countryCode: "NG",
        phone: "08012345678",
        phoneE164: "+2348012345678",
        kycStatus: "approved",
      })
      .onConflictDoUpdate({
        target: schema.userProfiles.userId,
        set: {
          countryCode: "NG",
          phone: "08012345678",
          phoneE164: "+2348012345678",
          kycStatus: "approved",
          updatedAt: new Date(),
        },
      });

    const [wallet] = await db
      .insert(schema.wallets)
      .values({
        userId: user.user.id,
        name: "Rent",
        category: "rent",
        currency: "NGN",
      })
      .returning();
    const [rule] = await db
      .insert(schema.splitRules)
      .values({
        userId: user.user.id,
        name: "Rent rule",
        destinationType: "wallet",
        walletId: wallet.id,
        beneficiaryId: null,
        method: "fixed",
        value: 50_000,
        priority: 1,
        status: "active",
        activatedAt: new Date(),
      })
      .returning();

    const response = await patchExpectedSalaryDate(user.cookie, {
      expectedSalaryDay: 31,
    });
    expect(response.status).toBe(200);
    expect((await response.json()).data.profile.expectedSalaryDay).toBe(31);

    const [execution] = await db
      .select()
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.userId, user.user.id))
      .limit(1);
    expect(execution).toBeUndefined();

    const allocations = await db
      .select()
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.ruleId, rule.id));
    expect(allocations).toHaveLength(0);

    const payments = await db
      .select()
      .from(schema.salaryPayments)
      .where(eq(schema.salaryPayments.userId, user.user.id));
    expect(payments).toHaveLength(0);

    const ledgerTransactions = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(eq(schema.ledgerTransactions.userId, user.user.id));
    expect(ledgerTransactions).toHaveLength(0);

    const [ruleAfter] = await db
      .select()
      .from(schema.splitRules)
      .where(eq(schema.splitRules.id, rule.id));
    expect(ruleAfter).toMatchObject({
      id: rule.id,
      status: "active",
      priority: 1,
    });
  });
});
