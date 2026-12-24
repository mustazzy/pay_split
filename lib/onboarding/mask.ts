import { parsePhoneNumberFromString } from "libphonenumber-js";
import type { KycIdType } from "@/lib/onboarding/steps";

/**
 * Mask an email for status displays and API responses.
 * `ada.lovelace@example.com` → `ad••••••••••@example.com`.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) return "•••";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const visible = local.slice(0, local.length >= 4 ? 2 : 1);
  return `${visible}${"•".repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

/**
 * Mask an E.164 phone number while keeping the calling code and the first and
 * last two national digits: `+2348012345678` → `+234 80••••••78`.
 */
export function maskPhoneE164(
  phoneE164: string | null | undefined,
): string | null {
  if (!phoneE164) return null;
  const parsed = parsePhoneNumberFromString(phoneE164);
  const digits = parsed?.nationalNumber ?? phoneE164.replace(/\D/g, "");
  if (!digits) return "••••";
  if (digits.length <= 4) return "•".repeat(Math.max(2, digits.length));
  const first = digits.slice(0, 2);
  const last = digits.slice(-2);
  const hidden = "•".repeat(
    Math.max(2, digits.length - first.length - last.length),
  );
  const masked = `${first}${hidden}${last}`;
  return parsed?.countryCallingCode
    ? `+${parsed.countryCallingCode} ${masked}`
    : masked;
}

const ID_TYPE_LABELS: Record<KycIdType, string> = {
  bvn: "BVN",
  nin: "NIN",
  international: "ID",
};

/** Show only the identifier type and final four characters. */
export function maskIdentifierLabel(
  idType: KycIdType,
  last4: string,
): string {
  const digits = last4.replace(/\D/g, "").slice(-4);
  return `${ID_TYPE_LABELS[idType]} ${"•".repeat(4)} ${digits.padStart(4, "•")}`;
}
