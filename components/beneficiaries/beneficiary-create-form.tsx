"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  ChevronDown,
  Landmark,
  Loader2,
  RefreshCw,
} from "lucide-react";
import {
  FormBanner,
  FormField,
  inputClass,
} from "@/components/auth/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requestApiJson } from "@/lib/api/client";
import { fieldErrors } from "@/lib/auth/validation";
import {
  BENEFICIARY_CATEGORY_HINTS,
  BENEFICIARY_CATEGORY_LABELS,
  isValidAccountNumberInput,
  normalizeAccountNumberInput,
} from "@/lib/beneficiaries/display";
import type { ResolvedBankAccountView } from "@/lib/beneficiaries/view-types";
import {
  BENEFICIARY_CATEGORIES,
  createBeneficiarySchema,
  type BeneficiaryCategory,
} from "@/lib/beneficiaries/validation";
import { cn } from "@/lib/utils";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";
import { useBankOptions } from "./use-bank-options";

type FieldName =
  | "name"
  | "category"
  | "bankCode"
  | "accountNumber"
  | "narration";
type FieldErrors = Partial<Record<FieldName, string>>;
type SubmitAction = "save" | "create-rule";

const NARRATION_MAX_LENGTH = 100;

function mapServerFieldErrors(
  fields: Record<string, string> | undefined,
): FieldErrors {
  if (!fields) return {};
  const mapped: FieldErrors = {};
  if (fields.name) mapped.name = fields.name;
  if (fields.category) mapped.category = fields.category;
  if (fields.bankCode) mapped.bankCode = fields.bankCode;
  if (fields.accountNumber) mapped.accountNumber = fields.accountNumber;
  if (fields.narration) mapped.narration = fields.narration;
  return mapped;
}

export function BeneficiaryCreateForm() {
  const router = useRouter();
  const { banks, status: banksStatus, error: banksError, retry: loadBanks } =
    useBankOptions();

  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [narration, setNarration] = useState("");
  const [resolvedAccountName, setResolvedAccountName] = useState<string | null>(
    null,
  );
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<SubmitAction | null>(null);
  const resolveRequestRef = useRef(0);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  const pending = pendingAction !== null;
  const selectedBank = banks.find((bank) => bank.code === bankCode);
  const normalizedAccountNumber = normalizeAccountNumberInput(accountNumber);

  function clearFieldError(field: FieldName) {
    setFormError(null);
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function clearResolution() {
    resolveRequestRef.current += 1;
    setResolvedAccountName(null);
    setResolveError(null);
    setResolving(false);
  }

  function handleBankChange(nextBankCode: string) {
    clearResolution();
    setBankCode(nextBankCode);
    clearFieldError("bankCode");
    clearFieldError("accountNumber");
  }

  function handleAccountNumberChange(nextValue: string) {
    clearResolution();
    setAccountNumber(nextValue);
    clearFieldError("accountNumber");
  }

  function validateAccountFields(): boolean {
    const nextErrors: FieldErrors = {};
    if (!bankCode) nextErrors.bankCode = "Choose a bank.";
    if (!normalizedAccountNumber) {
      nextErrors.accountNumber = "Enter a valid 10-digit account number.";
    } else if (!isValidAccountNumberInput(accountNumber)) {
      nextErrors.accountNumber = "Enter a valid 10-digit account number.";
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors((current) => ({ ...current, ...nextErrors }));
      setResolveError(null);
      return false;
    }
    return true;
  }

  async function resolveAccountName() {
    if (resolving || pending) return;
    setResolveError(null);
    setFormError(null);
    if (!validateAccountFields()) {
      focusFirstInvalid();
      return;
    }

    const requestId = ++resolveRequestRef.current;
    setResolving(true);
    setResolvedAccountName(null);
    const response = await requestApiJson<{
      account?: ResolvedBankAccountView;
    }>(
      `/api/v1/banks/resolve?bankCode=${encodeURIComponent(bankCode)}&accountNumber=${encodeURIComponent(normalizedAccountNumber)}`,
    );
    if (requestId !== resolveRequestRef.current) return;

    setResolving(false);
    if (!response.ok) {
      if (response.status === 401) {
        setFormError(
          "Your session has expired. Sign in again to verify this account.",
        );
        return;
      }
      if (response.fields?.accountNumber) {
        setErrors((current) => ({
          ...current,
          accountNumber: response.fields!.accountNumber,
        }));
        focusFirstInvalid();
        return;
      }
      if (response.fields?.bankCode) {
        setErrors((current) => ({
          ...current,
          bankCode: response.fields!.bankCode,
        }));
        focusFirstInvalid();
        return;
      }
      setResolveError(response.message);
      return;
    }

    const account = response.data.account;
    if (!account?.accountName) {
      setResolveError(
        "The bank did not return an account name. Check the details and try again.",
      );
      return;
    }

    setResolvedAccountName(account.accountName);
    setErrors((current) => {
      if (!current.accountNumber) return current;
      const next = { ...current };
      delete next.accountNumber;
      return next;
    });
  }

  function validateForSubmit() {
    const nextErrors: FieldErrors = {};
    const trimmedName = name.trim();
    if (!trimmedName) {
      nextErrors.name = "Beneficiary name is required.";
    } else if (trimmedName.length > 100) {
      nextErrors.name = "Beneficiary name must be 100 characters or fewer.";
    }

    if (!category) {
      nextErrors.category = "Select a beneficiary category.";
    } else if (
      !BENEFICIARY_CATEGORIES.includes(category as BeneficiaryCategory)
    ) {
      nextErrors.category = "Select a supported beneficiary category.";
    }

    if (!bankCode) {
      nextErrors.bankCode = "Choose a bank.";
    }
    if (!normalizedAccountNumber) {
      nextErrors.accountNumber = "Enter a valid 10-digit account number.";
    } else if (!isValidAccountNumberInput(accountNumber)) {
      nextErrors.accountNumber = "Enter a valid 10-digit account number.";
    }

    const trimmedNarration = narration.trim();
    if (trimmedNarration.length > NARRATION_MAX_LENGTH) {
      nextErrors.narration = "Narration must be 100 characters or fewer.";
    }

    const missingResolution =
      Object.keys(nextErrors).length === 0 &&
      !resolvedAccountName;

    if (Object.keys(nextErrors).length > 0) {
      return {
        ok: false as const,
        errors: nextErrors,
        formError: "Please check the highlighted fields.",
      };
    }

    if (missingResolution) {
      return {
        ok: false as const,
        errors: {
          accountNumber: "Resolve the account name to continue.",
        } satisfies FieldErrors,
        formError: "Resolve the account name before saving this beneficiary.",
      };
    }

    const parsed = createBeneficiarySchema.safeParse({
      name: trimmedName,
      category,
      bankCode,
      bankName: selectedBank?.name,
      accountNumber: normalizedAccountNumber,
      narration: trimmedNarration || null,
    });
    if (!parsed.success) {
      const parsedErrors = fieldErrors(parsed.error);
      const mapped: FieldErrors = {};
      if (parsedErrors.name) mapped.name = parsedErrors.name;
      if (parsedErrors.category) mapped.category = parsedErrors.category;
      if (parsedErrors.bankCode) mapped.bankCode = parsedErrors.bankCode;
      if (parsedErrors.accountNumber) {
        mapped.accountNumber = parsedErrors.accountNumber;
      }
      if (parsedErrors.narration) mapped.narration = parsedErrors.narration;
      return {
        ok: false as const,
        errors: mapped,
        formError:
          Object.keys(mapped).length > 0
            ? "Please check the highlighted fields."
            : parsedErrors.form ?? parsedErrors.bankName ?? "Please check the highlighted fields.",
      };
    }

    return { ok: true as const, data: parsed.data };
  }

  async function submit(action: SubmitAction) {
    if (pending) return;
    if (banksStatus !== "ready") {
      setFormError(
        banksStatus === "error"
          ? "The bank list could not be loaded. Retry before saving."
          : "Wait for the bank list to finish loading.",
      );
      return;
    }
    setFormError(null);
    setResolveError(null);
    const result = validateForSubmit();
    if (!result.ok) {
      setErrors(result.errors);
      setFormError(result.formError);
      focusFirstInvalid();
      return;
    }

    setErrors({});
    setPendingAction(action);
    const response = await requestApiJson<{
      beneficiary?: { id?: string };
    }>("/api/v1/beneficiaries", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(result.data),
    });

    if (!response.ok) {
      setPendingAction(null);
      const fieldErrorsMapped = mapServerFieldErrors(response.fields);
      setErrors(fieldErrorsMapped);
      if (response.status === 401) {
        setFormError(
          "Your session has expired. Sign in again to add this beneficiary.",
        );
      } else if (response.fields?.form) {
        setFormError(response.fields.form);
      } else if (Object.keys(fieldErrorsMapped).length > 0) {
        setFormError("Please check the highlighted fields.");
      } else {
        setFormError(response.message);
      }
      focusFirstInvalid();
      return;
    }

    const beneficiaryId = response.data.beneficiary?.id;
    if (!beneficiaryId) {
      setPendingAction(null);
      setFormError(
        "The beneficiary was saved, but we could not open it. Check your beneficiaries page.",
      );
      return;
    }

    setPendingAction(null);
    if (action === "create-rule") {
      router.push(
        `/split?destinationType=beneficiary&destinationId=${encodeURIComponent(beneficiaryId)}&create=1`,
      );
    } else {
      router.push(`/beneficiaries/${beneficiaryId}`);
    }
    router.refresh();
  }

  return (
    <section className="rounded-[1.25rem] border border-border bg-card p-6 sm:p-8">
      <p className="text-[0.8125rem] font-medium text-muted-foreground">
        New beneficiary
      </p>
      <h1 className="mt-2 font-display text-[2rem] leading-[1.1] font-semibold tracking-[-0.03em] text-foreground sm:text-[2.25rem]">
        Add a beneficiary
      </h1>
      <p className="mt-3 max-w-lg text-[0.95rem] leading-relaxed text-muted-foreground">
        Save someone you pay from your salary, like a landlord or family
        member. We check the account name with the bank before saving.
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
        {formError ? (
          <FormBanner variant="error">{formError}</FormBanner>
        ) : null}

        {banksStatus === "error" ? (
          <FormBanner
            variant="error"
            action={
              <Button
                type="button"
                variant="outline"
                onClick={() => void loadBanks()}
                className="h-9 rounded-lg px-3 text-[0.8125rem]"
              >
                <RefreshCw aria-hidden="true" />
                Retry bank list
              </Button>
            }
          >
            {banksError ?? "We could not load the bank list."}
          </FormBanner>
        ) : null}

        <FormField
          id="beneficiaryName"
          label="Beneficiary name"
          error={errors.name}
          hint="Use a name you will recognise, like Landlord or Mum."
        >
          <Input
            id="beneficiaryName"
            name="name"
            autoComplete="off"
            placeholder="e.g. Landlord"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              clearFieldError("name");
            }}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={
              errors.name ? "beneficiaryName-error" : "beneficiaryName-hint"
            }
            className={inputClass}
          />
        </FormField>

        <FormField
          id="beneficiaryCategory"
          label="Category"
          error={errors.category}
          hint={
            category &&
            BENEFICIARY_CATEGORY_HINTS[category as BeneficiaryCategory]
              ? BENEFICIARY_CATEGORY_HINTS[category as BeneficiaryCategory]
              : "Choose the kind of payment this beneficiary receives."
          }
        >
          <div className="relative">
            <select
              id="beneficiaryCategory"
              name="category"
              value={category}
              onChange={(event) => {
                setCategory(event.target.value);
                clearFieldError("category");
              }}
              aria-invalid={errors.category ? true : undefined}
              aria-describedby={
                errors.category
                  ? "beneficiaryCategory-error"
                  : "beneficiaryCategory-hint"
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
              {BENEFICIARY_CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {BENEFICIARY_CATEGORY_LABELS[value]}
                </option>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
          </div>
        </FormField>

        <div className="rounded-xl border border-border bg-secondary/20 p-4 sm:p-5">
          <div className="flex items-start gap-2.5">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-card text-primary">
              <Landmark className="size-[18px]" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold tracking-[-0.02em] text-foreground">
                Bank account
              </h2>
              <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
                Choose the bank, enter the 10-digit account number, then check
                the account name before saving.
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-5">
            <FormField
              id="beneficiaryBank"
              label="Bank"
              error={errors.bankCode}
              hint={
                banksStatus === "loading"
                  ? "Loading supported banks…"
                  : "Select the bank that holds this account."
              }
            >
              <div className="relative">
                <select
                  id="beneficiaryBank"
                  name="bankCode"
                  value={bankCode}
                  disabled={banksStatus !== "ready"}
                  onChange={(event) => handleBankChange(event.target.value)}
                  aria-invalid={errors.bankCode ? true : undefined}
                  aria-describedby={
                    errors.bankCode
                      ? "beneficiaryBank-error"
                      : "beneficiaryBank-hint"
                  }
                  className={cn(
                    inputClass,
                    "appearance-none pr-11 disabled:cursor-not-allowed disabled:bg-muted/60 disabled:opacity-70",
                    !bankCode && "text-muted-foreground",
                  )}
                >
                  <option value="" disabled>
                    {banksStatus === "loading"
                      ? "Loading banks…"
                      : banksStatus === "error"
                        ? "Banks unavailable"
                        : "Select a bank"}
                  </option>
                  {banks.map((bank) => (
                    <option key={bank.code} value={bank.code}>
                      {bank.name}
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
              id="beneficiaryAccountNumber"
              label="Account number"
              error={errors.accountNumber}
              hint="Enter a valid 10-digit account number."
            >
              <Input
                id="beneficiaryAccountNumber"
                name="accountNumber"
                inputMode="numeric"
                autoComplete="off"
                placeholder="0123456789"
                value={accountNumber}
                onChange={(event) =>
                  handleAccountNumberChange(event.target.value)
                }
                aria-invalid={errors.accountNumber ? true : undefined}
                aria-describedby={
                  errors.accountNumber
                    ? "beneficiaryAccountNumber-error"
                    : "beneficiaryAccountNumber-hint"
                }
                className={cn(inputClass, "font-mono tracking-[0.08em]")}
              />
            </FormField>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <Button
                type="button"
                variant="outline"
                onClick={() => void resolveAccountName()}
                disabled={
                  resolving ||
                  pending ||
                  banksStatus !== "ready" ||
                  !bankCode ||
                  !normalizedAccountNumber
                }
                className="h-11 rounded-xl px-4"
              >
                {resolving ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 aria-hidden="true" />
                )}
                {resolving ? "Checking account…" : "Resolve account name"}
              </Button>
              <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
                The bank confirms the account name. You cannot edit it.
              </p>
            </div>

            {resolveError ? (
              <FormBanner variant="error">{resolveError}</FormBanner>
            ) : null}

            {resolvedAccountName ? (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-xl border border-success/20 bg-success-muted px-4 py-3.5"
              >
                <CheckCircle2
                  className="mt-0.5 size-4 shrink-0 text-success"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-[0.75rem] font-medium text-success">
                    Account name confirmed
                  </p>
                  <p className="mt-1 text-sm font-semibold text-foreground">
                    {resolvedAccountName}
                  </p>
                  <p className="mt-0.5 text-[0.75rem] leading-relaxed text-muted-foreground">
                    Payouts to this beneficiary will use this bank account.
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <FormField
          id="beneficiaryNarration"
          label="Narration (optional)"
          error={errors.narration}
          hint="Add a note that appears on transfers to this beneficiary."
          action={
            <span className="text-[0.75rem] tabular-nums text-muted-foreground">
              {narration.length}/{NARRATION_MAX_LENGTH}
            </span>
          }
        >
          <Input
            id="beneficiaryNarration"
            name="narration"
            autoComplete="off"
            maxLength={NARRATION_MAX_LENGTH}
            placeholder="e.g. Monthly rent"
            value={narration}
            onChange={(event) => {
              setNarration(event.target.value);
              clearFieldError("narration");
            }}
            aria-invalid={errors.narration ? true : undefined}
            aria-describedby={
              errors.narration
                ? "beneficiaryNarration-error"
                : "beneficiaryNarration-hint"
            }
            className={inputClass}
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
                Saving beneficiary…
              </>
            ) : (
              "Save beneficiary"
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
                Saving beneficiary…
              </>
            ) : (
              "Save and create rule"
            )}
          </Button>
        </div>
        <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
          Save and create rule opens the split rule builder with this
          beneficiary already selected. Nothing is sent until you review and
          activate the rule.
        </p>
      </form>
    </section>
  );
}
