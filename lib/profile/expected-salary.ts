export const EXPECTED_SALARY_TIME_ZONE = "Africa/Lagos";

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

/**
 * Resolve the calendar date in Lagos for a given instant. Nigeria uses WAT
 * (UTC+1) all year, but using Intl keeps this correct if the zone rules ever
 * change and avoids relying on the server's local timezone.
 */
export function getLagosCalendarDate(now: Date = new Date()): CalendarDate {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: EXPECTED_SALARY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const day = Number(parts.find((part) => part.type === "day")?.value);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day)
  ) {
    throw new Error("Unable to resolve the current Lagos calendar date.");
  }
  return { year, month, day };
}

/**
 * Compute the next expected salary date for a day-of-month preference.
 *
 * - The result is a date-only string (YYYY-MM-DD) in Africa/Lagos.
 * - Days that do not exist in a month clamp to that month's last day
 *   (e.g. day 31 in February becomes 28/29).
 * - If today is after this month's clamped date, the next month is used.
 * - This is display-only and never triggers salary confirmation or a split.
 */
export function computeNextExpectedSalaryDate(
  expectedSalaryDay: number,
  now: Date = new Date(),
): string {
  if (
    !Number.isInteger(expectedSalaryDay) ||
    expectedSalaryDay < 1 ||
    expectedSalaryDay > 31
  ) {
    throw new RangeError("Expected salary day must be between 1 and 31.");
  }

  const today = getLagosCalendarDate(now);
  let year = today.year;
  let month = today.month;
  let candidateDay = Math.min(
    expectedSalaryDay,
    daysInMonth(year, month),
  );

  if (today.day > candidateDay) {
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    candidateDay = Math.min(
      expectedSalaryDay,
      daysInMonth(year, month),
    );
  }

  return `${year}-${pad2(month)}-${pad2(candidateDay)}`;
}
