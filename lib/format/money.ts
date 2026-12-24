const CURRENCY_FRACTION_DIGITS = 2;

const formatterCache = new Map<string, Intl.NumberFormat>();

function getCurrencyFormatter(currency: string): Intl.NumberFormat | null {
  const cached = formatterCache.get(currency);
  if (cached) return cached;
  try {
    const formatter = new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency,
      minimumFractionDigits: CURRENCY_FRACTION_DIGITS,
      maximumFractionDigits: CURRENCY_FRACTION_DIGITS,
    });
    formatterCache.set(currency, formatter);
    return formatter;
  } catch {
    return null;
  }
}

/**
 * Format an integer minor-unit amount for display. Money stays in integer
 * minor units in data and is only converted at the presentation boundary.
 */
export function formatMinorUnits(
  amountMinor: number,
  currency = "NGN",
): string {
  const safeMinor = Number.isFinite(amountMinor) ? Math.trunc(amountMinor) : 0;
  const major = safeMinor / 100;
  const formatter = getCurrencyFormatter(currency);
  if (formatter) return formatter.format(major);
  return `${currency} ${major.toFixed(CURRENCY_FRACTION_DIGITS)}`;
}

/**
 * Format an integer minor-unit amount as a compact major-unit value without
 * the currency symbol, for small inline labels.
 */
export function formatMinorUnitsPlain(amountMinor: number): string {
  const safeMinor = Number.isFinite(amountMinor) ? Math.trunc(amountMinor) : 0;
  return new Intl.NumberFormat("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeMinor / 100);
}

/**
 * Format an integer minor-unit amount for a currency input. Whole naira values
 * stay compact; fractional values keep two decimals.
 */
export function formatMinorUnitsInput(amountMinor: number | null): string {
  if (amountMinor === null) return "";
  const safeMinor = Number.isFinite(amountMinor) ? Math.trunc(amountMinor) : 0;
  const major = safeMinor / 100;
  return Number.isInteger(major) ? String(major) : major.toFixed(2);
}

export type MoneyInputParseResult =
  | { ok: true; amountMinor: number }
  | { ok: false; error: string };

/**
 * Parse a user-entered major-unit amount (for example naira) into integer
 * minor units (kobo). Accepts optional thousands separators and up to two
 * decimal places, and never uses floating point for the conversion.
 */
export function parseMajorUnitsToMinor(raw: string): MoneyInputParseResult {
  const cleaned = raw.trim().replace(/,/g, "");
  if (!cleaned) {
    return { ok: false, error: "Enter an amount." };
  }
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return {
      ok: false,
      error: "Use numbers only, with up to 2 decimal places.",
    };
  }
  const [wholePart, fractionPart = ""] = cleaned.split(".");
  const paddedFraction = `${fractionPart}00`.slice(0, 2);
  let amountMinorBig: bigint;
  try {
    amountMinorBig = BigInt(wholePart) * BigInt(100) + BigInt(paddedFraction);
  } catch {
    return { ok: false, error: "Use numbers only, with up to 2 decimal places." };
  }
  if (amountMinorBig <= BigInt(0)) {
    return { ok: false, error: "Enter an amount greater than zero." };
  }
  if (amountMinorBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { ok: false, error: "Amount is too large." };
  }
  return { ok: true, amountMinor: Number(amountMinorBig) };
}
