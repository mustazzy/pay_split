import { z } from "zod";

export const WALLET_CATEGORIES = [
  "savings",
  "emergency",
  "rent",
  "bills",
  "education",
  "travel",
  "investment",
  "other",
] as const;

export type WalletCategory = (typeof WALLET_CATEGORIES)[number];

const walletNameField = z
  .string({ error: "Wallet name is required" })
  .trim()
  .min(1, "Wallet name is required")
  .max(100, "Wallet name must be 100 characters or fewer");

const walletCategoryField = z.enum(WALLET_CATEGORIES, {
  error: "Select a supported wallet category",
});

const targetAmountField = z
  .number({ error: "Enter a target amount in minor units" })
  .int("Target amount must be a whole number of minor units")
  .positive("Target amount must be greater than zero")
  .max(Number.MAX_SAFE_INTEGER, "Target amount is too large")
  .nullable();

const descriptionField = z
  .string({ error: "Description must be text" })
  .trim()
  .max(500, "Description must be 500 characters or fewer")
  .nullable();

export const createWalletSchema = z.object({
  name: walletNameField,
  category: walletCategoryField,
  targetAmountMinor: targetAmountField.optional(),
  description: descriptionField.optional(),
});

export const updateWalletSchema = z
  .object({
    name: walletNameField.optional(),
    category: walletCategoryField.optional(),
    targetAmountMinor: targetAmountField.optional(),
    description: descriptionField.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    error: "Provide at least one field to update.",
  });

export type CreateWalletInput = z.infer<typeof createWalletSchema>;
export type UpdateWalletInput = z.infer<typeof updateWalletSchema>;
