export type SplitPlannerDestinationType = "wallet" | "beneficiary";
export type SplitPlannerMethod = "fixed" | "percentage";
export type SplitPlanAllocationStatus = "planned" | "skipped";
export type SplitPlanSkipReason = "insufficient_funds" | "zero_amount";

export interface SplitPlannerRule {
  id: string;
  name: string;
  destinationType: SplitPlannerDestinationType;
  destinationId: string;
  destinationName: string;
  method: SplitPlannerMethod;
  /** Fixed: kobo (>= 1). Percentage: basis points (1..10000, 100 = 1%). */
  value: number;
  priority: number;
  createdAt: Date | string;
}

export interface SplitPlanAllocation {
  ruleId: string;
  ruleName: string;
  destinationType: SplitPlannerDestinationType;
  destinationId: string;
  destinationName: string;
  method: SplitPlannerMethod;
  value: number;
  priority: number;
  requestedMinor: number;
  availableBeforeMinor: number;
  allocatedMinor: number;
  status: SplitPlanAllocationStatus;
  skipReason: SplitPlanSkipReason | null;
}

export interface SplitPlan {
  /** Original confirmed salary (or available pool for manual runs). */
  baseAmountMinor: number;
  /** Maximum amount this execution may allocate. Always <= baseAmountMinor. */
  poolMinor: number;
  allocations: SplitPlanAllocation[];
  totalRequestedMinor: number;
  totalAllocatedMinor: number;
  allocatedWalletMinor: number;
  allocatedBeneficiaryMinor: number;
  /** Sum of requested amounts for skipped rules (never deducted from the pool). */
  skippedMinor: number;
  /** Unallocated funds left in the salary account. */
  remainderMinor: number;
}

const ZERO_BIGINT = BigInt(0);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const PERCENTAGE_DENOMINATOR = BigInt(10_000);

function assertSafeInteger(
  value: number,
  label: string,
  minimum = 0,
): void {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(
      `${label} must be a safe integer greater than or equal to ${minimum}.`,
    );
  }
}

function assertNonEmptyString(value: string, label: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new RangeError(`${label} is required.`);
  }
}

function createdAtMs(rule: SplitPlannerRule): number {
  const time =
    rule.createdAt instanceof Date
      ? rule.createdAt.getTime()
      : new Date(rule.createdAt).getTime();
  if (!Number.isFinite(time)) {
    throw new RangeError(`Rule ${rule.id} has an invalid createdAt date.`);
  }
  return time;
}

function assertRule(rule: SplitPlannerRule): void {
  assertNonEmptyString(rule.id, "Rule id");
  assertNonEmptyString(rule.name, "Rule name");
  assertNonEmptyString(rule.destinationId, "Rule destination id");
  assertNonEmptyString(rule.destinationName, "Rule destination name");
  if (
    rule.destinationType !== "wallet" &&
    rule.destinationType !== "beneficiary"
  ) {
    throw new RangeError(`Rule ${rule.id} has an invalid destination type.`);
  }
  if (rule.method !== "fixed" && rule.method !== "percentage") {
    throw new RangeError(`Rule ${rule.id} has an invalid method.`);
  }
  assertSafeInteger(rule.value, `Rule ${rule.id} value`, 1);
  if (rule.method === "percentage" && rule.value > 10_000) {
    throw new RangeError(
      `Rule ${rule.id} percentage must be between 1 and 10000 basis points.`,
    );
  }
  assertSafeInteger(rule.priority, `Rule ${rule.id} priority`, 1);
  if (rule.priority > 10) {
    throw new RangeError(`Rule ${rule.id} priority must be between 1 and 10.`);
  }
  createdAtMs(rule);
}

function toSafeNumber(value: bigint, label: string): number {
  if (value < ZERO_BIGINT || value > MAX_SAFE_BIGINT) {
    throw new RangeError(`${label} is outside the safe integer range.`);
  }
  return Number(value);
}

/**
 * Pure split planner (FR-15, FR-19).
 *
 * Rules are evaluated in deterministic execution order:
 * priority ASC, createdAt ASC, id ASC (priority 1 is highest).
 *
 * All money math uses BigInt internally. Percentage rules always use the
 * original `baseAmountMinor` as their base (never the shrinking remainder),
 * with floor rounding to whole kobo:
 *
 *   requested = (baseAmountMinor * value) / 10000
 *
 * A rule is either fully allocated or skipped — never partially allocated.
 * A skipped rule does not consume any of the remaining pool, so lower-priority
 * rules can still be funded. The final remainder stays in the salary account.
 */
export function planSplit(
  baseAmountMinor: number,
  poolMinor: number,
  rules: readonly SplitPlannerRule[],
): SplitPlan {
  assertSafeInteger(baseAmountMinor, "Base amount");
  assertSafeInteger(poolMinor, "Pool amount");
  if (poolMinor > baseAmountMinor) {
    throw new RangeError("Pool amount cannot exceed the base amount.");
  }

  const seenIds = new Set<string>();
  const normalizedRules = rules.map((rule) => {
    assertRule(rule);
    if (seenIds.has(rule.id)) {
      throw new RangeError(`Duplicate split rule id: ${rule.id}`);
    }
    seenIds.add(rule.id);
    return { rule, createdAtMs: createdAtMs(rule) };
  });

  normalizedRules.sort((left, right) => {
    if (left.rule.priority !== right.rule.priority) {
      return left.rule.priority - right.rule.priority;
    }
    if (left.createdAtMs !== right.createdAtMs) {
      return left.createdAtMs - right.createdAtMs;
    }
    if (left.rule.id === right.rule.id) return 0;
    return left.rule.id < right.rule.id ? -1 : 1;
  });

  const base = BigInt(baseAmountMinor);
  let remaining = BigInt(poolMinor);
  let totalRequested = ZERO_BIGINT;
  let totalAllocated = ZERO_BIGINT;
  let allocatedWallet = ZERO_BIGINT;
  let allocatedBeneficiary = ZERO_BIGINT;
  let skipped = ZERO_BIGINT;

  const allocations: SplitPlanAllocation[] = [];

  for (const { rule } of normalizedRules) {
    const availableBefore = remaining;
    const requested =
      rule.method === "fixed"
        ? BigInt(rule.value)
        : (base * BigInt(rule.value)) / PERCENTAGE_DENOMINATOR;
    totalRequested += requested;

    if (requested === ZERO_BIGINT) {
      allocations.push({
        ruleId: rule.id,
        ruleName: rule.name,
        destinationType: rule.destinationType,
        destinationId: rule.destinationId,
        destinationName: rule.destinationName,
        method: rule.method,
        value: rule.value,
        priority: rule.priority,
        requestedMinor: 0,
        availableBeforeMinor: toSafeNumber(
          availableBefore,
          "Available-before amount",
        ),
        allocatedMinor: 0,
        status: "skipped",
        skipReason: "zero_amount",
      });
      continue;
    }

    if (requested <= remaining) {
      remaining -= requested;
      totalAllocated += requested;
      if (rule.destinationType === "wallet") {
        allocatedWallet += requested;
      } else {
        allocatedBeneficiary += requested;
      }
      allocations.push({
        ruleId: rule.id,
        ruleName: rule.name,
        destinationType: rule.destinationType,
        destinationId: rule.destinationId,
        destinationName: rule.destinationName,
        method: rule.method,
        value: rule.value,
        priority: rule.priority,
        requestedMinor: toSafeNumber(requested, "Requested amount"),
        availableBeforeMinor: toSafeNumber(
          availableBefore,
          "Available-before amount",
        ),
        allocatedMinor: toSafeNumber(requested, "Allocated amount"),
        status: "planned",
        skipReason: null,
      });
      continue;
    }

    skipped += requested;
    allocations.push({
      ruleId: rule.id,
      ruleName: rule.name,
      destinationType: rule.destinationType,
      destinationId: rule.destinationId,
      destinationName: rule.destinationName,
      method: rule.method,
      value: rule.value,
      priority: rule.priority,
      requestedMinor: toSafeNumber(requested, "Requested amount"),
      availableBeforeMinor: toSafeNumber(
        availableBefore,
        "Available-before amount",
      ),
      allocatedMinor: 0,
      status: "skipped",
      skipReason: "insufficient_funds",
    });
  }

  return {
    baseAmountMinor,
    poolMinor,
    allocations,
    totalRequestedMinor: toSafeNumber(totalRequested, "Total requested amount"),
    totalAllocatedMinor: toSafeNumber(totalAllocated, "Total allocated amount"),
    allocatedWalletMinor: toSafeNumber(
      allocatedWallet,
      "Allocated wallet amount",
    ),
    allocatedBeneficiaryMinor: toSafeNumber(
      allocatedBeneficiary,
      "Allocated beneficiary amount",
    ),
    skippedMinor: toSafeNumber(skipped, "Skipped amount"),
    remainderMinor: toSafeNumber(remaining, "Remainder amount"),
  };
}
