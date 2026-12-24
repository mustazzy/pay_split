import { describe, expect, it } from "vitest";
import {
  planSplit,
  type SplitPlannerRule,
} from "@/lib/splits/planner";

const DEFAULT_CREATED_AT = new Date("2026-01-01T09:00:00.000Z");

function rule(
  overrides: Partial<SplitPlannerRule> & Pick<SplitPlannerRule, "id">,
): SplitPlannerRule {
  return {
    name: "Rent",
    destinationType: "wallet",
    destinationId: "dest-1",
    destinationName: "Rent wallet",
    method: "fixed",
    value: 50_000,
    priority: 1,
    createdAt: DEFAULT_CREATED_AT,
    ...overrides,
  };
}

describe("split planner", () => {
  it("orders rules by priority and preserves allocation snapshots and totals", () => {
    const rules: SplitPlannerRule[] = [
      rule({
        id: "rule-3",
        name: "Landlord",
        destinationType: "beneficiary",
        destinationId: "ben-1",
        destinationName: "Landlord",
        method: "fixed",
        value: 30_000,
        priority: 3,
      }),
      rule({
        id: "rule-1",
        name: "Rent",
        destinationType: "wallet",
        destinationId: "wallet-1",
        destinationName: "Rent wallet",
        method: "fixed",
        value: 50_000,
        priority: 1,
      }),
      rule({
        id: "rule-2",
        name: "Savings",
        destinationType: "wallet",
        destinationId: "wallet-2",
        destinationName: "Savings wallet",
        method: "percentage",
        value: 2_500,
        priority: 2,
      }),
    ];
    const originalOrder = rules.map((item) => item.id);

    const plan = planSplit(200_000, 200_000, rules);

    expect(plan.allocations.map((allocation) => allocation.ruleId)).toEqual([
      "rule-1",
      "rule-2",
      "rule-3",
    ]);
    expect(plan.allocations[0]).toEqual({
      ruleId: "rule-1",
      ruleName: "Rent",
      destinationType: "wallet",
      destinationId: "wallet-1",
      destinationName: "Rent wallet",
      method: "fixed",
      value: 50_000,
      priority: 1,
      requestedMinor: 50_000,
      availableBeforeMinor: 200_000,
      allocatedMinor: 50_000,
      status: "planned",
      skipReason: null,
    });
    expect(plan.allocations[1]).toMatchObject({
      ruleId: "rule-2",
      ruleName: "Savings",
      destinationType: "wallet",
      destinationId: "wallet-2",
      destinationName: "Savings wallet",
      method: "percentage",
      value: 2_500,
      priority: 2,
      requestedMinor: 50_000,
      availableBeforeMinor: 150_000,
      allocatedMinor: 50_000,
      status: "planned",
      skipReason: null,
    });
    expect(plan.allocations[2]).toMatchObject({
      ruleId: "rule-3",
      destinationType: "beneficiary",
      destinationId: "ben-1",
      destinationName: "Landlord",
      requestedMinor: 30_000,
      availableBeforeMinor: 100_000,
      allocatedMinor: 30_000,
      status: "planned",
      skipReason: null,
    });
    expect(plan).toMatchObject({
      baseAmountMinor: 200_000,
      poolMinor: 200_000,
      totalRequestedMinor: 130_000,
      totalAllocatedMinor: 130_000,
      allocatedWalletMinor: 100_000,
      allocatedBeneficiaryMinor: 30_000,
      skippedMinor: 0,
      remainderMinor: 70_000,
    });
    expect(rules.map((item) => item.id)).toEqual(originalOrder);
  });

  it("breaks equal-priority ties by createdAt and then id", () => {
    const earlier = rule({
      id: "rule-earlier",
      value: 60_000,
      priority: 1,
      createdAt: new Date("2026-01-01T08:00:00.000Z"),
    });
    const later = rule({
      id: "rule-later",
      value: 60_000,
      priority: 1,
      createdAt: new Date("2026-01-01T09:00:00.000Z"),
    });

    const byCreatedAt = planSplit(100_000, 100_000, [later, earlier]);
    expect(byCreatedAt.allocations.map((item) => item.ruleId)).toEqual([
      "rule-earlier",
      "rule-later",
    ]);
    expect(byCreatedAt.allocations[0]).toMatchObject({
      status: "planned",
      allocatedMinor: 60_000,
      availableBeforeMinor: 100_000,
    });
    expect(byCreatedAt.allocations[1]).toMatchObject({
      status: "skipped",
      skipReason: "insufficient_funds",
      requestedMinor: 60_000,
      availableBeforeMinor: 40_000,
      allocatedMinor: 0,
    });

    const sameTimeA = rule({
      id: "rule-a",
      value: 60_000,
      priority: 2,
      createdAt: new Date("2026-01-02T09:00:00.000Z"),
    });
    const sameTimeB = rule({
      id: "rule-b",
      value: 60_000,
      priority: 2,
      createdAt: new Date("2026-01-02T09:00:00.000Z"),
    });

    const byId = planSplit(100_000, 100_000, [sameTimeB, sameTimeA]);
    expect(byId.allocations.map((item) => item.ruleId)).toEqual([
      "rule-a",
      "rule-b",
    ]);
    expect(byId.allocations[0].status).toBe("planned");
    expect(byId.allocations[1].status).toBe("skipped");
  });

  it("keeps the percentage base at the original salary even as the remainder shrinks", () => {
    const plan = planSplit(200_000, 200_000, [
      rule({ id: "half-1", method: "percentage", value: 5_000, priority: 1 }),
      rule({ id: "half-2", method: "percentage", value: 5_000, priority: 2 }),
      rule({ id: "ten-percent", method: "percentage", value: 1_000, priority: 3 }),
    ]);

    expect(plan.allocations[0]).toMatchObject({
      requestedMinor: 100_000,
      availableBeforeMinor: 200_000,
      allocatedMinor: 100_000,
      status: "planned",
    });
    // 50% is still calculated from the original 200,000, not the remaining 100,000.
    expect(plan.allocations[1]).toMatchObject({
      requestedMinor: 100_000,
      availableBeforeMinor: 100_000,
      allocatedMinor: 100_000,
      status: "planned",
    });
    expect(plan.allocations[2]).toMatchObject({
      requestedMinor: 20_000,
      availableBeforeMinor: 0,
      allocatedMinor: 0,
      status: "skipped",
      skipReason: "insufficient_funds",
    });
    expect(plan).toMatchObject({
      totalRequestedMinor: 220_000,
      totalAllocatedMinor: 200_000,
      skippedMinor: 20_000,
      remainderMinor: 0,
    });
  });

  it("skips a whole percentage rule when combined percentages exceed the pool", () => {
    const plan = planSplit(100_000, 100_000, [
      rule({ id: "sixty-1", method: "percentage", value: 6_000, priority: 1 }),
      rule({ id: "sixty-2", method: "percentage", value: 6_000, priority: 2 }),
    ]);

    expect(plan.allocations[0]).toMatchObject({
      requestedMinor: 60_000,
      allocatedMinor: 60_000,
      status: "planned",
    });
    expect(plan.allocations[1]).toMatchObject({
      requestedMinor: 60_000,
      availableBeforeMinor: 40_000,
      allocatedMinor: 0,
      status: "skipped",
      skipReason: "insufficient_funds",
    });
    expect(plan).toMatchObject({
      totalAllocatedMinor: 60_000,
      skippedMinor: 60_000,
      remainderMinor: 40_000,
    });
  });

  it("skips an unaffordable rule completely and continues with lower-priority rules", () => {
    const plan = planSplit(100_000, 100_000, [
      rule({ id: "rent", value: 70_000, priority: 1 }),
      rule({ id: "too-big", value: 50_000, priority: 2 }),
      rule({ id: "bills", value: 20_000, priority: 3 }),
      rule({ id: "savings", value: 10_000, priority: 4 }),
    ]);

    expect(
      plan.allocations.map((item) => ({
        id: item.ruleId,
        status: item.status,
        requested: item.requestedMinor,
        availableBefore: item.availableBeforeMinor,
        allocated: item.allocatedMinor,
        skipReason: item.skipReason,
      })),
    ).toEqual([
      {
        id: "rent",
        status: "planned",
        requested: 70_000,
        availableBefore: 100_000,
        allocated: 70_000,
        skipReason: null,
      },
      {
        id: "too-big",
        status: "skipped",
        requested: 50_000,
        availableBefore: 30_000,
        allocated: 0,
        skipReason: "insufficient_funds",
      },
      {
        id: "bills",
        status: "planned",
        requested: 20_000,
        availableBefore: 30_000,
        allocated: 20_000,
        skipReason: null,
      },
      {
        id: "savings",
        status: "planned",
        requested: 10_000,
        availableBefore: 10_000,
        allocated: 10_000,
        skipReason: null,
      },
    ]);
    expect(plan).toMatchObject({
      totalRequestedMinor: 150_000,
      totalAllocatedMinor: 100_000,
      allocatedWalletMinor: 100_000,
      allocatedBeneficiaryMinor: 0,
      skippedMinor: 50_000,
      remainderMinor: 0,
    });
  });

  it("never partially allocates when the pool is one kobo short", () => {
    const short = planSplit(99_999, 99_999, [
      rule({ id: "exact", value: 100_000 }),
    ]);
    expect(short.allocations[0]).toMatchObject({
      requestedMinor: 100_000,
      availableBeforeMinor: 99_999,
      allocatedMinor: 0,
      status: "skipped",
      skipReason: "insufficient_funds",
    });
    expect(short).toMatchObject({
      totalAllocatedMinor: 0,
      skippedMinor: 100_000,
      remainderMinor: 99_999,
    });

    const exact = planSplit(100_000, 100_000, [
      rule({ id: "exact", value: 100_000 }),
    ]);
    expect(exact.allocations[0]).toMatchObject({
      requestedMinor: 100_000,
      availableBeforeMinor: 100_000,
      allocatedMinor: 100_000,
      status: "planned",
      skipReason: null,
    });
    expect(exact.remainderMinor).toBe(0);
  });

  it("rounds percentages down to whole kobo and skips zero-kobo requests", () => {
    const plan = planSplit(99, 99, [
      rule({ id: "rounds-to-zero", method: "percentage", value: 100, priority: 1 }),
      rule({ id: "fixed", method: "fixed", value: 50, priority: 2 }),
      rule({ id: "still-zero", method: "percentage", value: 100, priority: 3 }),
      rule({ id: "half-floored", method: "percentage", value: 5_000, priority: 4 }),
    ]);

    expect(plan.allocations[0]).toMatchObject({
      requestedMinor: 0,
      availableBeforeMinor: 99,
      allocatedMinor: 0,
      status: "skipped",
      skipReason: "zero_amount",
    });
    expect(plan.allocations[1]).toMatchObject({
      requestedMinor: 50,
      availableBeforeMinor: 99,
      allocatedMinor: 50,
      status: "planned",
    });
    expect(plan.allocations[2]).toMatchObject({
      requestedMinor: 0,
      availableBeforeMinor: 49,
      allocatedMinor: 0,
      status: "skipped",
      skipReason: "zero_amount",
    });
    // 99 * 50% = 49.5 kobo -> floor to 49 kobo.
    expect(plan.allocations[3]).toMatchObject({
      requestedMinor: 49,
      availableBeforeMinor: 49,
      allocatedMinor: 49,
      status: "planned",
    });
    expect(plan).toMatchObject({
      totalRequestedMinor: 99,
      totalAllocatedMinor: 99,
      skippedMinor: 0,
      remainderMinor: 0,
    });

    const fraction = planSplit(999_999, 999_999, [
      rule({ id: "thirty-three", method: "percentage", value: 3_333 }),
    ]);
    expect(fraction.allocations[0]).toMatchObject({
      requestedMinor: 333_299,
      allocatedMinor: 333_299,
      status: "planned",
    });
    expect(fraction.remainderMinor).toBe(666_700);
  });

  it("uses BigInt math for large safe-integer amounts", () => {
    const base = Number.MAX_SAFE_INTEGER;
    const oneBasisPoint = planSplit(base, base, [
      rule({ id: "one-bps", method: "percentage", value: 1 }),
    ]);
    const expectedRequested = Number(
      (BigInt(base) * BigInt(1)) / BigInt(10_000),
    );

    expect(oneBasisPoint.allocations[0]).toMatchObject({
      requestedMinor: expectedRequested,
      allocatedMinor: expectedRequested,
      status: "planned",
    });
    expect(oneBasisPoint.remainderMinor).toBe(base - expectedRequested);

    const all = planSplit(base, base, [
      rule({ id: "all", method: "percentage", value: 10_000 }),
    ]);
    expect(all.allocations[0]).toMatchObject({
      requestedMinor: base,
      allocatedMinor: base,
      status: "planned",
    });
    expect(all.remainderMinor).toBe(0);
  });

  it("handles no rules, a smaller pool than base, and a zero pool", () => {
    expect(planSplit(100_000, 100_000, [])).toEqual({
      baseAmountMinor: 100_000,
      poolMinor: 100_000,
      allocations: [],
      totalRequestedMinor: 0,
      totalAllocatedMinor: 0,
      allocatedWalletMinor: 0,
      allocatedBeneficiaryMinor: 0,
      skippedMinor: 0,
      remainderMinor: 100_000,
    });

    const partialPool = planSplit(200_000, 100_000, [
      rule({ id: "half", method: "percentage", value: 5_000 }),
    ]);
    expect(partialPool.allocations[0]).toMatchObject({
      requestedMinor: 100_000,
      availableBeforeMinor: 100_000,
      allocatedMinor: 100_000,
      status: "planned",
    });
    expect(partialPool.remainderMinor).toBe(0);

    const emptyPool = planSplit(0, 0, [
      rule({ id: "fixed", method: "fixed", value: 1_000, priority: 1 }),
      rule({ id: "percent", method: "percentage", value: 100, priority: 2 }),
    ]);
    expect(emptyPool.allocations[0]).toMatchObject({
      requestedMinor: 1_000,
      availableBeforeMinor: 0,
      allocatedMinor: 0,
      status: "skipped",
      skipReason: "insufficient_funds",
    });
    expect(emptyPool.allocations[1]).toMatchObject({
      requestedMinor: 0,
      availableBeforeMinor: 0,
      allocatedMinor: 0,
      status: "skipped",
      skipReason: "zero_amount",
    });
    expect(emptyPool.remainderMinor).toBe(0);
  });

  it("rejects invalid amounts, rules and duplicate rule ids", () => {
    for (const [base, pool] of [
      [-1, 0],
      [1.5, 0],
      [Number.MAX_SAFE_INTEGER + 1, 0],
      [1_000, -1],
      [1_000, 1.5],
      [1_000, 1_001],
      [Number.NaN, 0],
    ] as const) {
      expect(() => planSplit(base, pool, [])).toThrow(RangeError);
    }

    const invalidRules: Array<SplitPlannerRule> = [
      rule({ id: "" }),
      rule({ id: "blank-name", name: "   " }),
      rule({ id: "blank-dest", destinationId: "" }),
      rule({ id: "blank-dest-name", destinationName: "" }),
      rule({
        id: "bad-destination-type",
        destinationType: "card" as unknown as SplitPlannerRule["destinationType"],
      }),
      rule({
        id: "bad-method",
        method: "variable" as unknown as SplitPlannerRule["method"],
      }),
      rule({ id: "zero-value", value: 0 }),
      rule({ id: "negative-value", value: -1 }),
      rule({ id: "fractional-value", value: 1.5 }),
      rule({ id: "too-high-percentage", method: "percentage", value: 10_001 }),
      rule({ id: "zero-priority", priority: 0 }),
      rule({ id: "high-priority", priority: 11 }),
      rule({ id: "fractional-priority", priority: 1.5 }),
      rule({ id: "bad-date", createdAt: new Date("invalid") }),
      rule({ id: "bad-date-string", createdAt: "not-a-date" }),
    ];

    for (const invalidRule of invalidRules) {
      expect(() => planSplit(1_000, 1_000, [invalidRule])).toThrow(RangeError);
    }

    expect(() =>
      planSplit(1_000, 1_000, [
        rule({ id: "duplicate", value: 100, priority: 1 }),
        rule({ id: "duplicate", value: 200, priority: 2 }),
      ]),
    ).toThrow(/Duplicate split rule id/);
  });
});
