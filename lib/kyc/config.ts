import type { KycIdType } from "@/lib/onboarding/steps";
import { getCountry } from "@/lib/profile/countries";

export const INTERNATIONAL_DOCUMENT_TYPES = [
  { value: "passport", label: "Passport" },
  { value: "national_id", label: "National ID card" },
  { value: "drivers_license", label: "Driver's licence" },
] as const;

export type InternationalDocumentType =
  (typeof INTERNATIONAL_DOCUMENT_TYPES)[number]["value"];

export interface KycFieldDefinition {
  name: string;
  label: string;
  type: "text" | "date" | "select";
  required: boolean;
  options?: readonly { value: string; label: string }[];
  placeholder?: string;
  help?: string;
  maxLength?: number;
  /** Pattern used to validate text values on both client and server. */
  pattern?: string;
}

export interface KycIdentifierDefinition {
  idType: Extract<KycIdType, "bvn" | "nin">;
  label: string;
  fieldName: string;
  length: number;
  inputMode: "numeric";
  placeholder: string;
  help: string;
}

export interface KycFlowConfig {
  countryCode: string;
  countryName: string;
  path: "nigeria" | "international";
  idTypes: readonly KycIdType[];
  requiresCode: boolean;
  requiresLiveness: boolean;
  manualReview: boolean;
  identifiers: readonly KycIdentifierDefinition[];
  fields: readonly KycFieldDefinition[];
  instructions: string;
}

const NIGERIA_IDENTIFIERS: readonly KycIdentifierDefinition[] = [
  {
    idType: "bvn",
    label: "BVN",
    fieldName: "bvn",
    length: 11,
    inputMode: "numeric",
    placeholder: "11-digit BVN",
    help: "Your Bank Verification Number is 11 digits.",
  },
  {
    idType: "nin",
    label: "NIN",
    fieldName: "nin",
    length: 11,
    inputMode: "numeric",
    placeholder: "11-digit NIN",
    help: "Your National Identity Number is 11 digits.",
  },
];

const NIGERIA_FLOW: Omit<KycFlowConfig, "countryCode" | "countryName"> = {
  path: "nigeria",
  idTypes: ["bvn", "nin"],
  requiresCode: true,
  requiresLiveness: true,
  manualReview: false,
  identifiers: NIGERIA_IDENTIFIERS,
  fields: [],
  instructions:
    "Choose BVN or NIN, enter the 11-digit number, confirm the code we send to your phone, then complete a quick liveness check.",
};

const INTERNATIONAL_FIELDS: readonly KycFieldDefinition[] = [
  {
    name: "documentType",
    label: "Identity document",
    type: "select",
    required: true,
    options: INTERNATIONAL_DOCUMENT_TYPES,
    help: "Choose the government-issued ID you will use for verification.",
  },
  {
    name: "documentNumber",
    label: "Document number",
    type: "text",
    required: true,
    placeholder: "e.g. P12345678",
    maxLength: 40,
    pattern: "^[A-Za-z0-9-]{4,40}$",
    help: "Enter the number exactly as it appears on the document.",
  },
  {
    name: "dateOfBirth",
    label: "Date of birth",
    type: "date",
    required: true,
    help: "Use the date shown on your identity document.",
  },
  {
    name: "address",
    label: "Residential address",
    type: "text",
    required: false,
    placeholder: "Street, city, postal code",
    maxLength: 200,
    help: "Optional. May help speed up review.",
  },
];

const INTERNATIONAL_FLOW: Omit<KycFlowConfig, "countryCode" | "countryName"> = {
  path: "international",
  idTypes: ["international"],
  requiresCode: false,
  requiresLiveness: false,
  manualReview: true,
  identifiers: [],
  fields: INTERNATIONAL_FIELDS,
  instructions:
    "Enter the identity document details configured for your country. Our verification team will review them and tell you if anything else is needed.",
};

/**
 * Returns the KYC configuration for a supported country, or null when the
 * country is missing/unsupported. Kept pure so UI and API share one source.
 */
export function getKycFlowConfig(
  countryCode: string | null | undefined,
): KycFlowConfig | null {
  const country = getCountry(countryCode);
  if (!country) return null;
  const base = country.kycPath === "nigeria" ? NIGERIA_FLOW : INTERNATIONAL_FLOW;
  return {
    ...base,
    countryCode: country.code,
    countryName: country.name,
  };
}

export const DOJAH_SANDBOX_TEST_IDENTIFIERS = {
  bvn: "22222222222",
  nin: "70123456789",
} as const;

/**
 * Dojah's sandbox only accepts its documented test identifiers. Surface those
 * values only when the app is pointed at the Dojah sandbox, never in live mode.
 */
export function getSandboxTestIdentifiers(
  provider: string,
  baseUrl: string,
): Partial<Record<"bvn" | "nin", string>> | null {
  if (provider !== "dojah") return null;
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    if (host === "sandbox.dojah.io" || host.endsWith(".sandbox.dojah.io")) {
      return { ...DOJAH_SANDBOX_TEST_IDENTIFIERS };
    }
  } catch {
    return null;
  }
  return null;
}

export interface KycStartInput {
  idType: KycIdType;
  identifier: string;
  documentType?: InternationalDocumentType;
  dateOfBirth?: string;
  address?: string;
}

export type KycStartValidation =
  | { ok: true; data: KycStartInput }
  | { ok: false; fields: Record<string, string> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return false;
  if (date.toISOString().slice(0, 10) !== value) return false;
  return date.getTime() <= Date.now();
}

/**
 * Validate the body of a start-verification request against the country's
 * configured flow. Field errors never echo the submitted identifier.
 */
export function validateKycStartInput(
  countryCode: string | null | undefined,
  body: unknown,
): KycStartValidation {
  const flow = getKycFlowConfig(countryCode);
  if (!flow) {
    return {
      ok: false,
      fields: { country: "Set up your country in your profile first." },
    };
  }
  if (!isRecord(body)) {
    return { ok: false, fields: { idType: "Choose how you want to verify your identity." } };
  }

  const rawIdType = typeof body.idType === "string" ? body.idType.trim().toLowerCase() : "";
  if (!flow.idTypes.includes(rawIdType as KycIdType)) {
    return {
      ok: false,
      fields: {
        idType:
          flow.path === "nigeria"
            ? "Choose BVN or NIN."
            : "Choose the identity document configured for your country.",
      },
    };
  }
  const idType = rawIdType as KycIdType;

  if (flow.path === "nigeria") {
    const definition = flow.identifiers.find((item) => item.idType === idType);
    if (!definition) {
      return { ok: false, fields: { idType: "Choose BVN or NIN." } };
    }
    const raw = typeof body.identifier === "string" ? body.identifier : "";
    const normalized = raw.replace(/[\s-]/g, "");
    if (!/^\d{11}$/.test(normalized)) {
      return {
        ok: false,
        fields: {
          identifier: `Enter a valid 11-digit ${definition.label}.`,
        },
      };
    }
    return { ok: true, data: { idType, identifier: normalized } };
  }

  // International configured path.
  const fields: Record<string, string> = {};
  const documentType =
    typeof body.documentType === "string" ? body.documentType.trim() : "";
  if (
    !INTERNATIONAL_DOCUMENT_TYPES.some(
      (option) => option.value === documentType,
    )
  ) {
    fields.documentType = "Choose the identity document you will use.";
  }

  const documentNumber =
    typeof body.documentNumber === "string"
      ? body.documentNumber.trim().toUpperCase()
      : "";
  if (!documentNumber) {
    fields.documentNumber = "Document number is required.";
  } else if (!/^[A-Z0-9-]{4,40}$/.test(documentNumber)) {
    fields.documentNumber =
      "Enter a valid document number using letters, numbers and hyphens.";
  }

  const dateOfBirth =
    typeof body.dateOfBirth === "string" ? body.dateOfBirth.trim() : "";
  if (!dateOfBirth) {
    fields.dateOfBirth = "Date of birth is required.";
  } else if (!isValidIsoDate(dateOfBirth)) {
    fields.dateOfBirth = "Enter a valid date of birth that is not in the future.";
  }

  let address: string | undefined;
  if (body.address !== undefined && body.address !== null) {
    if (typeof body.address !== "string") {
      fields.address = "Enter a valid residential address.";
    } else {
      const trimmed = body.address.trim();
      if (trimmed.length > 200) {
        fields.address = "Keep the address under 200 characters.";
      } else if (trimmed.length > 0) {
        address = trimmed;
      }
    }
  }

  if (Object.keys(fields).length > 0) {
    return { ok: false, fields };
  }

  return {
    ok: true,
    data: {
      idType: "international",
      // The document number is encrypted at rest exactly like a BVN/NIN.
      identifier: documentNumber,
      documentType: documentType as InternationalDocumentType,
      dateOfBirth,
      address,
    },
  };
}

/** Whether a flow requires the SMS/email verification code step. */
export function flowRequiresCode(flow: KycFlowConfig | null): boolean {
  return Boolean(flow?.requiresCode);
}

export function flowRequiresLiveness(flow: KycFlowConfig | null): boolean {
  return Boolean(flow?.requiresLiveness);
}
