import {
  getCountryCallingCode,
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js";

export interface SupportedCountry {
  code: CountryCode;
  name: string;
  dialCode: string;
  currency: string;
  kycPath: "nigeria" | "international";
  /** Example national-format number used in placeholders and error copy. */
  example: string;
}

/**
 * Countries the product can onboard today. Nigeria is the primary market and
 * uses the BVN/NIN flow; other listed markets follow the "international" KYC
 * configuration path. Keep this list as the single source of truth for
 * profile validation, phone formatting and country selectors.
 */
export const SUPPORTED_COUNTRIES = [
  {
    code: "NG",
    name: "Nigeria",
    dialCode: "+234",
    currency: "NGN",
    kycPath: "nigeria",
    example: "0801 234 5678",
  },
  {
    code: "GH",
    name: "Ghana",
    dialCode: "+233",
    currency: "GHS",
    kycPath: "international",
    example: "024 123 4567",
  },
  {
    code: "KE",
    name: "Kenya",
    dialCode: "+254",
    currency: "KES",
    kycPath: "international",
    example: "0712 345 678",
  },
  {
    code: "ZA",
    name: "South Africa",
    dialCode: "+27",
    currency: "ZAR",
    kycPath: "international",
    example: "082 123 4567",
  },
  {
    code: "GB",
    name: "United Kingdom",
    dialCode: "+44",
    currency: "GBP",
    kycPath: "international",
    example: "020 7946 0958",
  },
  {
    code: "US",
    name: "United States",
    dialCode: "+1",
    currency: "USD",
    kycPath: "international",
    example: "202 555 0123",
  },
] as const satisfies readonly SupportedCountry[];

export type SupportedCountryCode = (typeof SUPPORTED_COUNTRIES)[number]["code"];

export const SUPPORTED_COUNTRY_CODES = SUPPORTED_COUNTRIES.map(
  (country) => country.code,
) as [SupportedCountryCode, ...SupportedCountryCode[]];

export function getCountry(
  code: string | null | undefined,
): SupportedCountry | undefined {
  if (!code) return undefined;
  const normalized = code.trim().toUpperCase();
  return SUPPORTED_COUNTRIES.find((country) => country.code === normalized);
}

export function countryLabel(country: SupportedCountry): string {
  return `${country.name} (${country.dialCode})`;
}

export type PhoneValidationResult =
  | { ok: true; phoneE164: string }
  | { ok: false; error: string };

function invalidPhoneMessage(country: SupportedCountry): string {
  return `Enter a valid ${country.name} phone number, such as ${country.example}.`;
}

/**
 * Validate a phone number against the selected country's numbering plan and
 * normalise it to E.164. National numbers are parsed with the selected
 * country; international numbers are only accepted when their calling code
 * matches the selected country.
 */
export function validatePhoneForCountry(
  countryCode: string,
  rawPhone: string,
): PhoneValidationResult {
  const country = getCountry(countryCode);
  if (!country) {
    return { ok: false, error: "Select your country first." };
  }
  const phone = rawPhone.trim();
  if (!phone) {
    return { ok: false, error: "Phone number is required" };
  }
  const parsed = parsePhoneNumberFromString(phone, country.code);
  if (!parsed || !parsed.isValid()) {
    return { ok: false, error: invalidPhoneMessage(country) };
  }
  const expectedCallingCode = getCountryCallingCode(country.code);
  if (parsed.countryCallingCode !== expectedCallingCode) {
    return { ok: false, error: invalidPhoneMessage(country) };
  }
  return { ok: true, phoneE164: parsed.number };
}
