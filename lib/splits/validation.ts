import { z } from "zod";

const MAX_AMOUNT = Number.MAX_SAFE_INTEGER;

export const runSplitNowSchema = z.object({
  confirm: z.literal(true, {
    error: "Confirm the reviewed split plan to run it.",
  }),
  reviewToken: z
    .string({ error: "Review the split plan before running it." })
    .trim()
    .min(1, "Review the split plan before running it.")
    .max(200, "The review token is too long."),
  expectedPoolMinor: z
    .number({ error: "Expected pool amount is required." })
    .int("Expected pool amount must be a whole number of kobo.")
    .min(0, "Expected pool amount cannot be negative.")
    .max(MAX_AMOUNT, "Expected pool amount is too large."),
  expectedTotalAllocatedMinor: z
    .number({ error: "Expected allocated amount is required." })
    .int("Expected allocated amount must be a whole number of kobo.")
    .min(0, "Expected allocated amount cannot be negative.")
    .max(MAX_AMOUNT, "Expected allocated amount is too large."),
});

export const EXECUTION_STATUSES = [
  "pending",
  "processing",
  "successful",
  "partially_completed",
  "failed",
] as const;
export const EXECUTION_TRIGGERS = ["automatic", "manual", "admin"] as const;

export const splitExecutionListQuerySchema = z.object({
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
  status: z
    .enum(["all", ...EXECUTION_STATUSES], {
      error: "Choose a valid execution status filter.",
    })
    .optional(),
  trigger: z
    .enum(["all", ...EXECUTION_TRIGGERS], {
      error: "Choose a valid execution trigger filter.",
    })
    .optional(),
});

export type RunSplitNowRequestBody = z.infer<typeof runSplitNowSchema>;
export type SplitExecutionListQuery = z.infer<
  typeof splitExecutionListQuerySchema
>;
