import { z } from "zod";

export const BENEFICIARY_CATEGORIES = [
  "family",
  "personal",
  "rent",
  "utilities",
  "education",
  "bills",
  "other",
] as const;

export type BeneficiaryCategory = (typeof BENEFICIARY_CATEGORIES)[number];

const nameField = z
  .string({ error: "Beneficiary name is required" })
  .trim()
  .min(1, "Beneficiary name is required")
  .max(100, "Beneficiary name must be 100 characters or fewer");

const categoryField = z.enum(BENEFICIARY_CATEGORIES, {
  error: "Select a supported beneficiary category",
});

const bankCodeField = z
  .string({ error: "Choose a bank" })
  .trim()
  .min(1, "Choose a bank.")
  .max(20, "Bank code must be 20 characters or fewer")
  .refine((value) => !/\s/.test(value), "Choose a bank.");

const bankNameField = z
  .string({ error: "Bank name must be text" })
  .trim()
  .min(1, "Enter the bank name")
  .max(100, "Bank name must be 100 characters or fewer");

const accountNumberField = z
  .string({ error: "Enter a valid 10-digit account number." })
  .trim()
  .min(1, "Enter a valid 10-digit account number.")
  .max(30, "Enter a valid 10-digit account number.")
  .refine(
    (value) => /^\d{10}$/.test(value.replace(/[\s-]/g, "")),
    "Enter a valid 10-digit account number.",
  );

const narrationField = z
  .string({ error: "Narration must be text" })
  .trim()
  .max(100, "Narration must be 100 characters or fewer")
  .nullable();

export const createBeneficiarySchema = z.object({
  name: nameField,
  category: categoryField,
  bankCode: bankCodeField,
  bankName: bankNameField.optional(),
  accountNumber: accountNumberField,
  narration: narrationField.optional(),
});

export const updateBeneficiarySchema = z
  .object({
    name: nameField.optional(),
    category: categoryField.optional(),
    bankCode: bankCodeField.optional(),
    accountNumber: accountNumberField.optional(),
    narration: narrationField.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    error: "Provide at least one field to update.",
  });

export type CreateBeneficiaryInput = z.infer<typeof createBeneficiarySchema>;
export type UpdateBeneficiaryInput = z.infer<typeof updateBeneficiarySchema>;
