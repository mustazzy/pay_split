import { z } from "zod";

const ADMIN_PHONE_PATTERN = /^\+?[1-9]\d{6,14}$/;

export function normalizeAdminPhone(raw: string): string {
  return raw.replace(/[\s().-]/g, "");
}

const phoneField = z
  .string({ error: "Phone number is required" })
  .trim()
  .min(1, "Phone number is required")
  .max(32, "Phone number is too long")
  .transform((value) => normalizeAdminPhone(value))
  .refine(
    (value) => ADMIN_PHONE_PATTERN.test(value),
    "Enter a valid phone number with country code, e.g. +2348012345678",
  );

export const adminProfileUpdateSchema = z.object({
  firstName: z
    .string({ error: "First name is required" })
    .trim()
    .min(1, "First name is required")
    .max(100, "First name is too long"),
  lastName: z
    .string({ error: "Last name is required" })
    .trim()
    .min(1, "Last name is required")
    .max(100, "Last name is too long"),
  phone: phoneField,
});

export type AdminProfileUpdateInput = z.infer<typeof adminProfileUpdateSchema>;
