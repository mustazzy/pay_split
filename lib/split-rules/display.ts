import { formatMinorUnitsInput } from "@/lib/format/money";
import type { RuleDestinationType, RuleMethod } from "./validation";
import type { SplitRuleActivationBlocker } from "./view-types";

export const RULE_METHOD_LABELS: Record<RuleMethod, string> = {
  fixed: "Fixed amount",
  percentage: "Percentage of salary",
};

export const ACTIVATION_BLOCKER_MESSAGES: Record<
  SplitRuleActivationBlocker,
  string
> = {
  RULE_NOT_DRAFT: "Only draft rules can be activated.",
  KYC_NOT_APPROVED:
    "Identity verification must be approved before this rule can be activated.",
  DESTINATION_UNAVAILABLE:
    "The destination wallet or beneficiary is no longer available.",
};

export function destinationTypeLabel(type: RuleDestinationType): string {
  return type === "wallet" ? "Wallet" : "Beneficiary";
}

export type PercentageParseResult =
  | { ok: true; basisPoints: number }
  | { ok: false; error: string };

/**
 * Parse a user-entered percentage (for example "12.5") into integer basis
 * points (1250) without using floating point.
 */
export function parsePercentageToBasisPoints(
  raw: string,
): PercentageParseResult {
  const cleaned = raw.trim().replace(/,/g, "");
  if (!cleaned) {
    return { ok: false, error: "Enter a percentage." };
  }
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return {
      ok: false,
      error: "Use numbers only, with up to 2 decimal places.",
    };
  }
  const [wholePart, fractionPart = ""] = cleaned.split(".");
  const paddedFraction = `${fractionPart}00`.slice(0, 2);
  let basisPoints: bigint;
  try {
    basisPoints =
      BigInt(wholePart) * BigInt(100) + BigInt(paddedFraction);
  } catch {
    return {
      ok: false,
      error: "Use numbers only, with up to 2 decimal places.",
    };
  }
  if (basisPoints <= BigInt(0)) {
    return { ok: false, error: "Enter a percentage greater than zero." };
  }
  if (basisPoints > BigInt(10_000)) {
    return {
      ok: false,
      error: "Percentage must be between 0.01% and 100%.",
    };
  }
  return { ok: true, basisPoints: Number(basisPoints) };
}

export function formatBasisPointsInput(basisPoints: number): string {
  const safe = Number.isFinite(basisPoints) ? Math.trunc(basisPoints) : 0;
  const whole = Math.floor(safe / 100);
  const fraction = safe % 100;
  if (fraction === 0) return String(whole);
  const decimals = String(fraction)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return `${whole}.${decimals}`;
}

export function formatRuleValueInput(method: RuleMethod, value: number): string {
  if (method === "fixed") return formatMinorUnitsInput(value);
  return formatBasisPointsInput(value);
}
