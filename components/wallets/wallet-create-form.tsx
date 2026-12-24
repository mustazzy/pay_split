"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Loader2 } from "lucide-react";
import {
  FormBanner,
  FormField,
  inputClass,
} from "@/components/auth/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requestApiJson } from "@/lib/api/client";
import { fieldErrors } from "@/lib/auth/validation";
import { parseMajorUnitsToMinor } from "@/lib/format/money";
import {
  WALLET_CATEGORIES,
  createWalletSchema,
  type WalletCategory,
} from "@/lib/wallets/validation";
import {
  WALLET_CATEGORY_HINTS,
  WALLET_CATEGORY_LABELS,
} from "@/lib/wallets/display";
import { cn } from "@/lib/utils";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";

type FieldName = "name" | "category" | "targetAmount" | "description";
type FieldErrors = Partial<Record<FieldName, string>>;
type SubmitAction = "save" | "create-rule";

const DESCRIPTION_MAX_LENGTH = 500;

function mapServerFieldErrors(
  fields: Record<string, string> | undefined,
): FieldErrors {
  if (!fields) return {};
  const mapped: FieldErrors = {};
  if (fields.name) mapped.name = fields.name;
  if (fields.category) mapped.category = fields.category;
  if (fields.targetAmountMinor) mapped.targetAmount = fields.targetAmountMinor;
  if (fields.description) mapped.description = fields.description;
  return mapped;
}

export function WalletCreateForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [targetAmount, setTargetAmount] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<SubmitAction | null>(null);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  const pending = pendingAction !== null;

  function clearFieldError(field: FieldName) {
    setFormError(null);
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function validate() {
    const nextErrors: FieldErrors = {};
    const trimmedName = name.trim();
    if (!trimmedName) {
      nextErrors.name = "Wallet name is required.";
    } else if (trimmedName.length > 100) {
      nextErrors.name = "Wallet name must be 100 characters or fewer.";
    }

    if (!category) {
      nextErrors.category = "Select a wallet category.";
    } else if (!WALLET_CATEGORIES.includes(category as WalletCategory)) {
      nextErrors.category = "Select a supported wallet category.";
    }

    let targetAmountMinor: number | null = null;
    if (targetAmount.trim()) {
      const parsedTarget = parseMajorUnitsToMinor(targetAmount);
      if (!parsedTarget.ok) {
        nextErrors.targetAmount = parsedTarget.error;
      } else {
        targetAmountMinor = parsedTarget.amountMinor;
      }
    }

    const trimmedDescription = description.trim();
    if (trimmedDescription.length > DESCRIPTION_MAX_LENGTH) {
      nextErrors.description =
        "Description must be 500 characters or fewer.";
    }

    if (Object.keys(nextErrors).length > 0) {
      return { ok: false as const, errors: nextErrors };
    }

    const parsed = createWalletSchema.safeParse({
      name: trimmedName,
      category,
      targetAmountMinor,
      description: trimmedDescription || null,
    });
    if (!parsed.success) {
      const parsedErrors = fieldErrors(parsed.error);
      const mapped: FieldErrors = {};
      if (parsedErrors.name) mapped.name = parsedErrors.name;
      if (parsedErrors.category) mapped.category = parsedErrors.category;
      if (parsedErrors.targetAmountMinor) {
        mapped.targetAmount = parsedErrors.targetAmountMinor;
      }
      if (parsedErrors.description) {
        mapped.description = parsedErrors.description;
      }
      return { ok: false as const, errors: mapped };
    }

    return { ok: true as const, data: parsed.data };
  }

  async function submit(action: SubmitAction) {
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
    setPendingAction(action);
    const response = await requestApiJson<{ wallet?: { id?: string } }>(
      "/api/v1/wallets",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(result.data),
      },
    );

    if (!response.ok) {
      setPendingAction(null);
      setErrors(mapServerFieldErrors(response.fields));
      if (response.status === 401) {
        setFormError(
          "Your session has expired. Sign in again to create a wallet.",
        );
      } else if (response.fields && Object.keys(response.fields).length > 0) {
        setFormError("Please check the highlighted fields.");
      } else {
        setFormError(response.message);
      }
      focusFirstInvalid();
      return;
    }

    const walletId = response.data.wallet?.id;
    if (!walletId) {
      setPendingAction(null);
      setFormError(
        "The wallet was created, but we couldn't open it. Check your wallets page.",
      );
      return;
    }

    setPendingAction(null);
    if (action === "create-rule") {
      router.push(
        `/split?destinationType=wallet&destinationId=${encodeURIComponent(walletId)}&create=1`,
      );
    } else {
      router.push(`/wallets/${walletId}`);
    }
    router.refresh();
  }

  return (
    <section className="rounded-[1.25rem] border border-border bg-card p-6 sm:p-8">
      <p className="text-[0.8125rem] font-medium text-muted-foreground">
        New wallet
      </p>
      <h1 className="mt-2 font-display text-[2rem] leading-[1.1] font-semibold tracking-[-0.03em] text-foreground sm:text-[2.25rem]">
        Create a wallet
      </h1>
      <p className="mt-3 max-w-lg text-[0.95rem] leading-relaxed text-muted-foreground">
        Give part of your salary a named place to go. Add a target if you want
        to track progress toward a goal.
      </p>

      <form
        ref={formRef}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit("save");
        }}
        className="mt-7 space-y-5"
      >
        {formError ? <FormBanner variant="error">{formError}</FormBanner> : null}

        <FormField
          id="walletName"
          label="Wallet name"
          error={errors.name}
          hint="Use a short name you will recognise, like Rent savings or Emergency fund."
        >
          <Input
            id="walletName"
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
              errors.name ? "walletName-error" : "walletName-hint"
            }
            className={inputClass}
          />
        </FormField>

        <FormField
          id="walletCategory"
          label="Category"
          error={errors.category}
          hint={
            category && WALLET_CATEGORY_HINTS[category as WalletCategory]
              ? WALLET_CATEGORY_HINTS[category as WalletCategory]
              : "Choose the kind of goal this wallet supports."
          }
        >
          <div className="relative">
            <select
              id="walletCategory"
              name="category"
              value={category}
              onChange={(event) => {
                setCategory(event.target.value);
                clearFieldError("category");
              }}
              aria-invalid={errors.category ? true : undefined}
              aria-describedby={
                errors.category ? "walletCategory-error" : "walletCategory-hint"
              }
              className={cn(
                inputClass,
                "appearance-none pr-11",
                !category && "text-muted-foreground",
              )}
            >
              <option value="" disabled>
                Select a category
              </option>
              {WALLET_CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {WALLET_CATEGORY_LABELS[value]}
                </option>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
          </div>
        </FormField>

        <FormField
          id="targetAmount"
          label="Target amount (optional)"
          error={errors.targetAmount}
          hint="Set a goal in naira. Leave blank if this wallet does not need a target."
        >
          <div className="relative">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm font-medium text-muted-foreground"
            >
              ₦
            </span>
            <Input
              id="targetAmount"
              name="targetAmount"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={targetAmount}
              onChange={(event) => {
                setTargetAmount(event.target.value);
                clearFieldError("targetAmount");
              }}
              aria-invalid={errors.targetAmount ? true : undefined}
              aria-describedby={
                errors.targetAmount ? "targetAmount-error" : "targetAmount-hint"
              }
              className={cn(inputClass, "pl-8 tabular-nums")}
            />
          </div>
        </FormField>

        <FormField
          id="walletDescription"
          label="Description (optional)"
          error={errors.description}
          hint="Add a note about what this wallet is for."
          action={
            <span className="text-[0.75rem] tabular-nums text-muted-foreground">
              {description.length}/{DESCRIPTION_MAX_LENGTH}
            </span>
          }
        >
          <textarea
            id="walletDescription"
            name="description"
            rows={3}
            maxLength={DESCRIPTION_MAX_LENGTH}
            placeholder="e.g. Save toward next year's rent"
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
              clearFieldError("description");
            }}
            aria-invalid={errors.description ? true : undefined}
            aria-describedby={
              errors.description
                ? "walletDescription-error"
                : "walletDescription-hint"
            }
            className="min-h-28 w-full resize-y rounded-xl border border-input bg-card px-3.5 py-3 text-base text-foreground shadow-[inset_0_1px_0_rgba(15,50,74,0.04)] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/20 focus-visible:outline-none aria-invalid:border-destructive aria-invalid:ring-destructive/15 md:text-[0.95rem]"
          />
        </FormField>

        <div className="flex flex-col gap-3 pt-1 sm:flex-row">
          <Button
            type="submit"
            disabled={pending}
            className="h-12 rounded-xl px-5 text-[0.95rem] font-semibold sm:flex-1"
          >
            {pendingAction === "save" ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                Saving wallet…
              </>
            ) : (
              "Save wallet"
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => void submit("create-rule")}
            className="h-12 rounded-xl px-5 text-[0.95rem] sm:flex-1"
          >
            {pendingAction === "create-rule" ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                Saving wallet…
              </>
            ) : (
              "Save and create rule"
            )}
          </Button>
        </div>
        <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
          Save and create rule opens the split rule builder with this wallet
          already selected. Nothing is allocated until you review and activate
          the rule.
        </p>
      </form>
    </section>
  );
}
