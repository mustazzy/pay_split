import { z } from "zod";
import {
  SUPPORTED_COUNTRY_CODES,
  getCountry,
  validatePhoneForCountry,
} from "@/lib/profile/countries";

export const expectedSalaryDayField = z
  .number({ error: "Enter a day between 1 and 31" })
  .int("Expected salary day must be a whole number")
  .min(1, "Expected salary day must be between 1 and 31")
  .max(31, "Expected salary day must be between 1 and 31")
  .nullable();

export const profileUpdateSchema = z
  .object({
    countryCode: z
      .string({ error: "Select your country" })
      .trim()
      .min(1, "Select your country")
      .transform((value) => value.toUpperCase())
      .pipe(
        z.enum(SUPPORTED_COUNTRY_CODES, {
          error: "Select a supported country",
        }),
      ),
    phone: z
      .string({ error: "Phone number is required" })
      .trim()
      .min(1, "Phone number is required")
      .max(32, "Phone number is too long"),
    expectedSalaryDay: expectedSalaryDayField.optional(),
  })
  .superRefine((data, ctx) => {
    // Only validate the phone format once a supported country is selected.
    if (!getCountry(data.countryCode)) return;
    const check = validatePhoneForCountry(data.countryCode, data.phone);
    if (!check.ok) {
      ctx.addIssue({
        code: "custom",
        path: ["phone"],
        message: check.error,
      });
    }
  });

export const expectedSalaryDayUpdateSchema = z.object({
  expectedSalaryDay: expectedSalaryDayField,
});

const notificationPreferenceField = z.boolean({
  error: "Choose whether to receive this email",
});

export const notificationPreferencesUpdateSchema = z.object({
  notifySalaryReceived: notificationPreferenceField,
  notifySplitSummary: notificationPreferenceField,
  notifyReceipts: notificationPreferenceField,
});

export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;
export type ExpectedSalaryDayUpdateInput = z.infer<
  typeof expectedSalaryDayUpdateSchema
>;
export type NotificationPreferencesUpdateInput = z.infer<
  typeof notificationPreferencesUpdateSchema
>;
