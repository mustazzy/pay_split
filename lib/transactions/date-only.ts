const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const MAX_STATEMENT_RANGE_DAYS = 366;

export function isValidDateOnly(value: string): boolean {
  const match = DATE_ONLY_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
}

export function dateOnlyToUtcStart(dateOnly: string): Date {
  const [year, month, day] = dateOnly.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function dateRangeToBounds(from: string, to: string): {
  start: Date;
  endExclusive: Date;
} {
  const start = dateOnlyToUtcStart(from);
  const endExclusive = dateOnlyToUtcStart(to);
  endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
  return { start, endExclusive };
}

export function statementRangeDayCount(from: string, to: string): number {
  const { start, endExclusive } = dateRangeToBounds(from, to);
  return Math.round(
    (endExclusive.getTime() - start.getTime()) / 86_400_000,
  );
}

/**
 * Current calendar date in UTC as YYYY-MM-DD, used for statement defaults.
 */
export function utcDateOnly(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/**
 * First calendar day of the UTC month for a given date, as YYYY-MM-DD.
 */
export function utcMonthStart(date: Date = new Date()): string {
  return `${date.toISOString().slice(0, 7)}-01`;
}
