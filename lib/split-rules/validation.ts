import { z } from "zod";

export const RULE_DESTINATION_TYPES = ["wallet", "beneficiary"] as const;
export const RULE_METHODS = ["fixed", "percentage"] as const;
export const RULE_STATUSES = ["draft", "active", "paused"] as const;

export type RuleDestinationType = (typeof RULE_DESTINATION_TYPES)[number];
export type RuleMethod = (typeof RULE_METHODS)[number];
export type RuleStatus = (typeof RULE_STATUSES)[number];

export const MAX_FIXED_AMOUNT_MINOR = Number.MAX_SAFE_INTEGER;
export const MAX_PERCENTAGE_BASIS_POINTS = 10_000;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const nameField = z
  .string({ error: "Rule name is required" })
  .trim()
  .min(1, "Rule name is required")
  .max(100, "Rule name must be 100 characters or fewer");

const destinationTypeField = z.enum(RULE_DESTINATION_TYPES, {
  error: "Choose a destination type",
});

const destinationIdField = z
  .string({ error: "Choose a destination" })
  .trim()
  .regex(UUID_RE, "Choose a valid destination");

const methodField = z.enum(RULE_METHODS, {
  error: "Choose fixed amount or percentage",
});

const valueField = z
  .number({ error: "Enter an allocation value" })
  .int("Allocation value must be a whole number")
  .positive("Allocation value must be greater than zero")
  .max(MAX_FIXED_AMOUNT_MINOR, "Allocation value is too large");

const priorityField = z
  .number({ error: "Enter a priority" })
  .int("Priority must be a whole number")
  .min(1, "Priority must be between 1 and 10")
  .max(10, "Priority must be between 1 and 10");

function validatePercentageValue(
  method: RuleMethod,
  value: number,
  ctx: z.RefinementCtx,
): void {
  if (method === "percentage" && value > MAX_PERCENTAGE_BASIS_POINTS) {
    ctx.addIssue({
      code: "custom",
      path: ["value"],
      message:
        "Percentage must be between 0.01% and 100% (1-10000 basis points).",
    });
  }
}

export const createSplitRuleSchema = z
  .object({
    name: nameField,
    destinationType: destinationTypeField,
    destinationId: destinationIdField,
    method: methodField,
    value: valueField,
    priority: priorityField,
    // Drafts are created here; activation has its own explicit confirmation
    // endpoint. Accepting only "draft" prevents bypassing review.
    status: z
      .literal("draft", {
        error: "Save the rule as a draft, then confirm activation.",
      })
      .optional(),
  })
  .superRefine((data, ctx) => {
    validatePercentageValue(data.method, data.value, ctx);
  });

export const updateSplitRuleSchema = z
  .object({
    name: nameField.optional(),
    destinationType: destinationTypeField.optional(),
    destinationId: destinationIdField.optional(),
    method: methodField.optional(),
    value: valueField.optional(),
    priority: priorityField.optional(),
  })
  .superRefine((data, ctx) => {
    if (Object.keys(data).length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["form"],
        message: "Provide at least one field to update.",
      });
    }
    const hasDestinationType = data.destinationType !== undefined;
    const hasDestinationId = data.destinationId !== undefined;
    if (hasDestinationType !== hasDestinationId) {
      ctx.addIssue({
        code: "custom",
        path: [hasDestinationType ? "destinationId" : "destinationType"],
        message: "Provide both destinationType and destinationId to change the destination.",
      });
    }
    if (data.method && data.value !== undefined) {
      validatePercentageValue(data.method, data.value, ctx);
    }
  });

export const activateSplitRuleSchema = z.object({
  confirm: z.literal(true, {
    error: "Confirm activation to continue.",
  }),
});

export const splitRuleListQuerySchema = z.object({
  status: z.enum(["all", ...RULE_STATUSES], {
    error: "Choose a valid rule status filter.",
  }).optional(),
});

export type CreateSplitRuleInput = z.infer<typeof createSplitRuleSchema>;
export type UpdateSplitRuleInput = z.infer<typeof updateSplitRuleSchema>;
export type SplitRuleListQuery = z.infer<typeof splitRuleListQuerySchema>;
