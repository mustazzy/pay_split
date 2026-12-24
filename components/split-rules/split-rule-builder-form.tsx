"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Loader2 } from "lucide-react";
import {
  FormBanner,
  FormField,
  inputClass,
} from "@/components/auth/form-controls";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { Input } from "@/components/ui/input";
import { requestApiJson } from "@/lib/api/client";
import { parseMajorUnitsToMinor } from "@/lib/format/money";
import {
  formatRuleValueInput,
  parsePercentageToBasisPoints,
  RULE_METHOD_LABELS,
} from "@/lib/split-rules/display";
import type {
  SplitRuleDestinationOption,
  SplitRuleDetailView,
  SplitRuleView,
} from "@/lib/split-rules/view-types";
import type {
  RuleDestinationType,
  RuleMethod,
} from "@/lib/split-rules/validation";
import { cn } from "@/lib/utils";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";

type FieldName =
  | "name"
  | "destination"
  | "method"
  | "value"
  | "priority";
type FieldErrors = Partial<Record<FieldName, string>>;

const PRIORITIES = Array.from({ length: 10 }, (_, index) => index + 1);

function mapServerFieldErrors(
  fields: Record<string, string> | undefined,
): FieldErrors {
  if (!fields) return {};
  const mapped: FieldErrors = {};
  if (fields.name) mapped.name = fields.name;
  if (fields.destinationType || fields.destinationId || fields.destination) {
    mapped.destination =
      fields.destinationId ??
      fields.destinationType ??
      fields.destination ??
      "Choose a valid destination.";
  }
  if (fields.method) mapped.method = fields.method;
  if (fields.value) mapped.value = fields.value;
  if (fields.priority) mapped.priority = fields.priority;
  return mapped;
}

function destinationKey(type: RuleDestinationType, id: string): string {
  return `${type}:${id}`;
}

export interface SplitRuleBuilderFormProps {
  destinations: SplitRuleDestinationOption[];
  mode?: "create" | "edit";
  rule?: SplitRuleView;
  initialDestination?: {
    type: RuleDestinationType;
    id: string;
  } | null;
  onSaved?: (rule: SplitRuleDetailView) => void;
  onCancel?: () => void;
  onPendingChange?: (pending: boolean) => void;
  cancelHref?: string;
}

export function SplitRuleBuilderForm({
  destinations,
  mode = "create",
  rule,
  initialDestination = null,
  onSaved,
  onCancel,
  onPendingChange,
  cancelHref = "/split",
}: SplitRuleBuilderFormProps) {
  const router = useRouter();
  const uid = useId().replace(/:/g, "");
  const [name, setName] = useState(rule?.name ?? "");
  const [method, setMethod] = useState<RuleMethod>(rule?.method ?? "fixed");

  const options = [...destinations];
  if (rule) {
    const currentKey = destinationKey(rule.destinationType, rule.destinationId);
    if (
      !options.some(
        (option) => destinationKey(option.type, option.id) === currentKey,
      )
    ) {
      options.unshift({
        type: rule.destinationType,
        id: rule.destinationId,
        name: rule.destination?.name ?? "Unavailable destination",
        detail: rule.destination
          ? `${rule.destinationType === "wallet" ? "Wallet" : "Beneficiary"}`
          : "No longer available",
        existingRuleId: null,
      });
    }
  }

  const [destination, setDestination] = useState(() => {
    if (rule) {
      return destinationKey(rule.destinationType, rule.destinationId);
    }
    if (
      initialDestination &&
      destinations.some(
        (option) =>
          option.type === initialDestination.type &&
          option.id === initialDestination.id,
      )
    ) {
      return destinationKey(
        initialDestination.type,
        initialDestination.id,
      );
    }
    return "";
  });
  const [value, setValue] = useState(
    rule ? formatRuleValueInput(rule.method, rule.value) : "",
  );
  const [priority, setPriority] = useState(
    rule ? String(rule.priority) : "1",
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  function updatePending(next: boolean) {
    setPending(next);
    onPendingChange?.(next);
  }

  const noDestinations = mode === "create" && options.length === 0;
  const selectedDestination = options.find(
    (option) => destinationKey(option.type, option.id) === destination,
  );
  const walletOptions = options.filter((option) => option.type === "wallet");
  const beneficiaryOptions = options.filter(
    (option) => option.type === "beneficiary",
  );

  const nameId = `${uid}-name`;
  const destinationId = `${uid}-destination`;
  const methodId = `${uid}-method`;
  const valueId = `${uid}-value`;
  const priorityId = `${uid}-priority`;

  function clearFieldError(field: FieldName) {
    setFormError(null);
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function handleMethodChange(nextMethod: string) {
    setMethod(nextMethod as RuleMethod);
    setValue("");
    clearFieldError("method");
    setErrors((current) => {
      if (!current.value) return current;
      const next = { ...current };
      delete next.value;
      return next;
    });
  }

  function validate() {
    const nextErrors: FieldErrors = {};
    const trimmedName = name.trim();
    if (!trimmedName) {
      nextErrors.name = "Rule name is required.";
    } else if (trimmedName.length > 100) {
      nextErrors.name = "Rule name must be 100 characters or fewer.";
    }

    let destinationType: RuleDestinationType | null = null;
    let destinationId = "";
    const separator = destination.indexOf(":");
    if (!destination || separator <= 0) {
      nextErrors.destination = "Choose a destination.";
    } else {
      const type = destination.slice(0, separator);
      const id = destination.slice(separator + 1);
      if ((type !== "wallet" && type !== "beneficiary") || !id) {
        nextErrors.destination = "Choose a destination.";
      } else {
        destinationType = type;
        destinationId = id;
      }
    }

    if (method !== "fixed" && method !== "percentage") {
      nextErrors.method = "Choose fixed amount or percentage.";
    }

    let parsedValue: number | null = null;
    if (!value.trim()) {
      nextErrors.value =
        method === "fixed" ? "Enter a fixed amount." : "Enter a percentage.";
    } else if (method === "fixed") {
      const parsed = parseMajorUnitsToMinor(value);
      if (!parsed.ok) {
        nextErrors.value = parsed.error;
      } else {
        parsedValue = parsed.amountMinor;
      }
    } else {
      const parsed = parsePercentageToBasisPoints(value);
      if (!parsed.ok) {
        nextErrors.value = parsed.error;
      } else {
        parsedValue = parsed.basisPoints;
      }
    }

    const parsedPriority = /^\d+$/.test(priority.trim())
      ? Number(priority.trim())
      : Number.NaN;
    if (
      !Number.isInteger(parsedPriority) ||
      parsedPriority < 1 ||
      parsedPriority > 10
    ) {
      nextErrors.priority = "Priority must be between 1 and 10.";
    }

    if (Object.keys(nextErrors).length > 0) {
      return { ok: false as const, errors: nextErrors };
    }

    return {
      ok: true as const,
      payload: {
        name: trimmedName,
        destinationType: destinationType as RuleDestinationType,
        destinationId,
        method,
        value: parsedValue as number,
        priority: parsedPriority,
      },
    };
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFormError(null);
    const result = validate();
    if (!result.ok) {
      setErrors(result.errors);
      setFormError("Please check the highlighted fields.");
      focusFirstInvalid();
      return;
    }

    setErrors({});
    updatePending(true);
    const url =
      mode === "edit" && rule
        ? `/api/v1/split-rules/${rule.id}`
        : "/api/v1/split-rules";
    const response = await requestApiJson<{ rule?: SplitRuleDetailView }>(
      url,
      {
        method: mode === "edit" ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(result.payload),
      },
    );

    if (!response.ok) {
      updatePending(false);
      if (response.status === 401) {
        setErrors({});
        setFormError(
          "Your session has expired. Sign in again to save this rule.",
        );
        return;
      }
      const mapped = mapServerFieldErrors(response.fields);
      setErrors(mapped);
      if (
        response.status === 409 &&
        response.code === "RULE_ALREADY_EXISTS_FOR_DESTINATION" &&
        selectedDestination?.existingRuleId
      ) {
        setFormError(
          "This destination already has a split rule. Opening the existing rule so you can reconfigure it.",
        );
        router.push(
          `/split?edit=${encodeURIComponent(selectedDestination.existingRuleId)}`,
        );
        return;
      }
      if (Object.keys(mapped).length > 0) {
        setFormError(
          response.fields?.form ??
            (response.status === 409
              ? response.message
              : "Please check the highlighted fields."),
        );
      } else {
        setFormError(response.message);
      }
      focusFirstInvalid();
      return;
    }

    const savedRule = response.data.rule;
    if (!savedRule?.id) {
      updatePending(false);
      setFormError(
        "The rule was saved, but we couldn't load it. Check the split rules page.",
      );
      return;
    }

    updatePending(false);
    if (onSaved) {
      onSaved(savedRule);
      return;
    }
    if (mode === "edit") {
      router.push("/split");
      router.refresh();
    } else {
      router.push(`/split?review=${encodeURIComponent(savedRule.id)}`);
      router.refresh();
    }
  }

  if (noDestinations) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-secondary/25 px-4 py-5 sm:px-5">
        <p className="text-sm font-semibold text-foreground">
          No destinations yet
        </p>
        <p className="mt-1 max-w-md text-[0.8125rem] leading-relaxed text-muted-foreground">
          Create a wallet or beneficiary before adding a split rule. Rules
          always send salary to one of your saved destinations.
        </p>
        <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
          <ButtonLink
            href="/wallets/new"
            variant="outline"
            className="h-11 rounded-xl px-4"
          >
            Create wallet
          </ButtonLink>
          <ButtonLink
            href="/beneficiaries/new"
            variant="outline"
            className="h-11 rounded-xl px-4"
          >
            Create beneficiary
          </ButtonLink>
        </div>
      </div>
    );
  }

  const isPercentage = method === "percentage";

  return (
    <form ref={formRef} noValidate onSubmit={(event) => void submit(event)} className="space-y-5">
      {formError ? <FormBanner variant="error">{formError}</FormBanner> : null}

      <FormField
        id={nameId}
        label="Rule name"
        error={errors.name}
        hint="Use a short name you will recognise, like Rent or Family support."
      >
        <Input
          id={nameId}
          name="name"
          autoComplete="off"
          placeholder="e.g. Rent savings"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            clearFieldError("name");
          }}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={
            errors.name ? `${nameId}-error` : `${nameId}-hint`
          }
          className={inputClass}
        />
      </FormField>

      <FormField
        id={destinationId}
        label="Destination"
        error={errors.destination}
        hint={
          selectedDestination
            ? `${selectedDestination.type === "wallet" ? "Wallet" : "Beneficiary"} · ${selectedDestination.detail}`
            : "Choose the wallet or beneficiary that receives this allocation."
        }
      >
        <div className="relative">
          <select
            id={destinationId}
            name="destination"
            value={destination}
            onChange={(event) => {
              const nextDestination = event.target.value;
              const selected = options.find(
                (option) =>
                  destinationKey(option.type, option.id) === nextDestination,
              );
              if (mode === "create" && selected?.existingRuleId) {
                setFormError(
                  "This destination already has a split rule. Opening the existing rule so you can reconfigure it.",
                );
                router.push(
                  `/split?edit=${encodeURIComponent(selected.existingRuleId)}`,
                );
                return;
              }
              setDestination(nextDestination);
              clearFieldError("destination");
            }}
            aria-invalid={errors.destination ? true : undefined}
            aria-describedby={
              errors.destination
                ? `${destinationId}-error`
                : `${destinationId}-hint`
            }
            className={cn(
              inputClass,
              "appearance-none pr-11",
              !destination && "text-muted-foreground",
            )}
          >
            <option value="" disabled>
              Select a destination
            </option>
            {walletOptions.length > 0 ? (
              <optgroup label="Wallets">
                {walletOptions.map((option) => (
                  <option
                    key={destinationKey(option.type, option.id)}
                    value={destinationKey(option.type, option.id)}
                  >
                    {option.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {beneficiaryOptions.length > 0 ? (
              <optgroup label="Beneficiaries">
                {beneficiaryOptions.map((option) => (
                  <option
                    key={destinationKey(option.type, option.id)}
                    value={destinationKey(option.type, option.id)}
                  >
                    {option.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
          <ChevronDown
            className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
        </div>
      </FormField>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={methodId}
          label="Allocation method"
          error={errors.method}
          hint={
            isPercentage
              ? "Share of each confirmed salary."
              : "Set amount from each confirmed salary."
          }
        >
          <div className="relative">
            <select
              id={methodId}
              name="method"
              value={method}
              onChange={(event) => handleMethodChange(event.target.value)}
              aria-invalid={errors.method ? true : undefined}
              aria-describedby={
                errors.method ? `${methodId}-error` : `${methodId}-hint`
              }
              className={cn(inputClass, "appearance-none pr-11")}
            >
              <option value="fixed">{RULE_METHOD_LABELS.fixed}</option>
              <option value="percentage">
                {RULE_METHOD_LABELS.percentage}
              </option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
          </div>
        </FormField>

        <FormField
          id={valueId}
          label={isPercentage ? "Percentage" : "Fixed amount"}
          error={errors.value}
          hint={
            isPercentage
              ? "From 0.01% to 100% of each salary."
              : "Amount in naira from each salary."
          }
        >
          <div className="relative">
            {!isPercentage ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm font-medium text-muted-foreground"
              >
                ₦
              </span>
            ) : null}
            <Input
              id={valueId}
              name="value"
              inputMode="decimal"
              autoComplete="off"
              placeholder={isPercentage ? "10" : "0.00"}
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                clearFieldError("value");
              }}
              aria-invalid={errors.value ? true : undefined}
              aria-describedby={
                errors.value ? `${valueId}-error` : `${valueId}-hint`
              }
              className={cn(
                inputClass,
                "tabular-nums",
                !isPercentage ? "pl-8" : "pr-8",
              )}
            />
            {isPercentage ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-sm font-medium text-muted-foreground"
              >
                %
              </span>
            ) : null}
          </div>
        </FormField>
      </div>

      <FormField
        id={priorityId}
        label="Priority"
        error={errors.priority}
        hint="Priority 1 runs first. Lower numbers allocate salary earlier."
      >
        <div className="relative">
          <select
            id={priorityId}
            name="priority"
            value={priority}
            onChange={(event) => {
              setPriority(event.target.value);
              clearFieldError("priority");
            }}
            aria-invalid={errors.priority ? true : undefined}
            aria-describedby={
              errors.priority ? `${priorityId}-error` : `${priorityId}-hint`
            }
            className={cn(inputClass, "appearance-none pr-11")}
          >
            {PRIORITIES.map((option) => (
              <option key={option} value={String(option)}>
                {option}
              </option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
        </div>
      </FormField>

      <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
        {onCancel ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onCancel}
            className="h-12 rounded-xl px-5 text-[0.95rem] sm:w-auto"
          >
            Cancel
          </Button>
        ) : (
          <ButtonLink
            href={cancelHref}
            variant="outline"
            aria-disabled={pending}
            className="h-12 rounded-xl px-5 text-[0.95rem] sm:w-auto"
          >
            Cancel
          </ButtonLink>
        )}
        <Button
          type="submit"
          disabled={pending}
          className="h-12 rounded-xl px-5 text-[0.95rem] font-semibold sm:w-auto"
        >
          {pending ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              {mode === "edit" ? "Saving changes…" : "Saving draft…"}
            </>
          ) : mode === "edit" ? (
            "Save changes"
          ) : (
            "Save draft"
          )}
        </Button>
      </div>
    </form>
  );
}
