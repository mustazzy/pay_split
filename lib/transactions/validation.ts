import { z } from "zod";
import {
  MAX_STATEMENT_RANGE_DAYS,
  isValidDateOnly,
  statementRangeDayCount,
} from "./date-only";

export {
  dateOnlyToUtcStart,
  dateRangeToBounds,
  isValidDateOnly,
  statementRangeDayCount,
} from "./date-only";

export const TRANSACTION_TYPES = [
  "salary_received",
  "wallet_allocation",
  "beneficiary_transfer",
  "wallet_to_salary",
  "fee",
  "reversal",
  "refund",
] as const;

export const TRANSACTION_STATUSES = [
  "pending",
  "processing",
  "succeeded",
  "failed",
  "reversed",
] as const;

export const STATEMENT_FORMATS = ["csv", "pdf", "json"] as const;

const dateOnlySchema = z
  .string({ error: "Choose a valid date in YYYY-MM-DD format." })
  .trim()
  .refine(isValidDateOnly, "Choose a valid date in YYYY-MM-DD format.");

export const transactionListQuerySchema = z
  .object({
    limit: z.coerce
      .number({ error: "Limit must be between 1 and 100." })
      .int("Limit must be a whole number.")
      .min(1, "Limit must be between 1 and 100.")
      .max(100, "Limit must be between 1 and 100.")
      .optional(),
    offset: z.coerce
      .number({ error: "Offset must be zero or greater." })
      .int("Offset must be a whole number.")
      .min(0, "Offset must be zero or greater.")
      .max(1_000_000, "Offset is too large.")
      .optional(),
    type: z
      .enum(["all", ...TRANSACTION_TYPES], {
        error: "Choose a valid transaction type filter.",
      })
      .optional(),
    status: z
      .enum(["all", ...TRANSACTION_STATUSES], {
        error: "Choose a valid transaction status filter.",
      })
      .optional(),
    walletId: z
      .string({ error: "Choose a valid wallet filter." })
      .trim()
      .uuid("Choose a valid wallet filter.")
      .optional(),
    beneficiaryId: z
      .string({ error: "Choose a valid beneficiary filter." })
      .trim()
      .uuid("Choose a valid beneficiary filter.")
      .optional(),
    from: dateOnlySchema.optional(),
    to: dateOnlySchema.optional(),
    search: z
      .string({ error: "Search must be text." })
      .trim()
      .max(100, "Search must be 100 characters or fewer.")
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.from && value.to && value.from > value.to) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "End date must be on or after start date.",
      });
    }
  });

export const statementQuerySchema = z
  .object({
    from: dateOnlySchema,
    to: dateOnlySchema,
    format: z
      .enum(STATEMENT_FORMATS, {
        error: "Choose CSV, PDF or JSON statement format.",
      })
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.from > value.to) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "End date must be on or after start date.",
      });
      return;
    }
    if (statementRangeDayCount(value.from, value.to) > MAX_STATEMENT_RANGE_DAYS) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "Choose a date range of up to 366 days.",
      });
    }
  });

export type TransactionListQuery = z.infer<typeof transactionListQuerySchema>;
export type StatementQuery = z.infer<typeof statementQuerySchema>;
