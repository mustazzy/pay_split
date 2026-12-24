"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  ChevronDown,
  Landmark,
  Loader2,
  Pencil,
  RefreshCw,
  Trash2,
  X,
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
import type {
  BeneficiaryDetailView,
  ResolvedBankAccountView,
} from "@/lib/beneficiaries/view-types";
import {
  BENEFICIARY_CATEGORIES,
  updateBeneficiarySchema,
  type BeneficiaryCategory,
} from "@/lib/beneficiaries/validation";
import { cn } from "@/lib/utils";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";
import { useBankOptions } from "./use-bank-options";

type DialogKind = "edit" | "remove";
type EditFieldName =
  | "name"
  | "category"
  | "narration"
  | "bankCode"
  | "accountNumber";
type EditFieldErrors = Partial<Record<EditFieldName, string>>;

const NARRATION_MAX_LENGTH = 100;

function DialogFrame({
  labelledBy,
  describedBy,
  initialFocusRef,
  pending,
  onClose,
  children,
}: {
  labelledBy: string;
  describedBy: string;
  initialFocusRef: React.RefObject<HTMLElement | null>;
  pending: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    initialFocusRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [initialFocusRef]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !pending) {
        onClose();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [pending, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/40 p-4 sm:items-center"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !pending) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        className="max-h-[90svh] w-full max-w-lg overflow-y-auto rounded-[1.25rem] border border-border bg-card p-5 shadow-[0_24px_60px_rgba(15,50,74,0.28)] sm:p-6"
      >
        {children}
      </div>
    </div>
  );
}

function EditBeneficiaryDialog({
  beneficiary,
  onClose,
  onUpdated,
}: {
  beneficiary: BeneficiaryDetailView;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const [changeAccount, setChangeAccount] = useState(false);
  const { banks, status: banksStatus, error: banksError, retry: loadBanks } =
    useBankOptions(changeAccount);

  const [name, setName] = useState(beneficiary.name);
  const [category, setCategory] = useState<string>(beneficiary.category);
  const [narration, setNarration] = useState(beneficiary.narration ?? "");

  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [resolvedAccountName, setResolvedAccountName] = useState<string | null>(
    null,
  );
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const [errors, setErrors] = useState<EditFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const resolveRequestRef = useRef(0);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  const titleId = "edit-beneficiary-title";
  const descriptionId = "edit-beneficiary-description";

  const normalizedAccountNumber = normalizeAccountNumberInput(accountNumber);
  const selectedBank = banks.find((bank) => bank.code === bankCode);

  function clearFieldError(field: EditFieldName) {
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

  function handleChangeAccountToggle(checked: boolean) {
    if (pending) return;
    setChangeAccount(checked);
    clearResolution();
    setErrors((current) => {
      const next = { ...current };
      delete next.bankCode;
      delete next.accountNumber;
      return next;
    });
    setFormError(null);
  }

  async function resolveAccountName() {
    if (resolving || pending) return;
    setResolveError(null);
    setFormError(null);

    const nextErrors: EditFieldErrors = {};
    if (!bankCode) nextErrors.bankCode = "Choose a bank.";
    if (!normalizedAccountNumber) {
      nextErrors.accountNumber = "Enter a valid 10-digit account number.";
    } else if (!isValidAccountNumberInput(accountNumber)) {
      nextErrors.accountNumber = "Enter a valid 10-digit account number.";
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors((current) => ({ ...current, ...nextErrors }));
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

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFormError(null);
    setResolveError(null);

    const nextErrors: EditFieldErrors = {};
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
    const trimmedNarration = narration.trim();
    if (trimmedNarration.length > NARRATION_MAX_LENGTH) {
      nextErrors.narration = "Narration must be 100 characters or fewer.";
    }

    if (changeAccount) {
      if (!bankCode) nextErrors.bankCode = "Choose a bank.";
      if (!normalizedAccountNumber) {
        nextErrors.accountNumber = "Enter a valid 10-digit account number.";
      } else if (!isValidAccountNumberInput(accountNumber)) {
        nextErrors.accountNumber = "Enter a valid 10-digit account number.";
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setFormError("Please check the highlighted fields.");
      focusFirstInvalid();
      return;
    }

    if (changeAccount && !resolvedAccountName) {
      setErrors({
        accountNumber: "Resolve the account name to continue.",
      });
      setFormError("Resolve the new account name before saving.");
      focusFirstInvalid();
      return;
    }

    const payload: {
      name: string;
      category: string;
      narration: string | null;
      bankCode?: string;
      accountNumber?: string;
    } = {
      name: trimmedName,
      category,
      narration: trimmedNarration || null,
    };
    if (changeAccount) {
      payload.bankCode = bankCode;
      payload.accountNumber = normalizedAccountNumber;
    }

    const parsed = updateBeneficiarySchema.safeParse(payload);
    if (!parsed.success) {
      const parsedErrors = fieldErrors(parsed.error);
      const mapped: EditFieldErrors = {};
      if (parsedErrors.name) mapped.name = parsedErrors.name;
      if (parsedErrors.category) mapped.category = parsedErrors.category;
      if (parsedErrors.narration) mapped.narration = parsedErrors.narration;
      if (parsedErrors.bankCode) mapped.bankCode = parsedErrors.bankCode;
      if (parsedErrors.accountNumber) {
        mapped.accountNumber = parsedErrors.accountNumber;
      }
      setErrors(mapped);
      setFormError(
        Object.keys(mapped).length > 0
          ? "Please check the highlighted fields."
          : parsedErrors.form ?? "Please check the highlighted fields.",
      );
      focusFirstInvalid();
      return;
    }

    setErrors({});
    setPending(true);
    const response = await requestApiJson<{
      beneficiary?: BeneficiaryDetailView;
    }>(`/api/v1/beneficiaries/${beneficiary.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(parsed.data),
    });

    setPending(false);
    if (!response.ok) {
      const serverFields = response.fields;
      const mapped: EditFieldErrors = {};
      if (serverFields?.name) mapped.name = serverFields.name;
      if (serverFields?.category) mapped.category = serverFields.category;
      if (serverFields?.narration) mapped.narration = serverFields.narration;
      if (serverFields?.bankCode) mapped.bankCode = serverFields.bankCode;
      if (serverFields?.accountNumber) {
        mapped.accountNumber = serverFields.accountNumber;
      }
      setErrors(mapped);
      if (response.status === 401) {
        setFormError(
          "Your session has expired. Sign in again to update this beneficiary.",
        );
      } else if (serverFields?.form) {
        setFormError(serverFields.form);
      } else if (Object.keys(mapped).length > 0) {
        setFormError("Please check the highlighted fields.");
      } else {
        setFormError(response.message);
      }
      focusFirstInvalid();
      return;
    }

    onUpdated();
  }

  return (
    <DialogFrame
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusRef={nameInputRef}
      pending={pending}
      onClose={onClose}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id={titleId}
            className="font-display text-xl font-semibold tracking-[-0.02em] text-foreground"
          >
            Edit beneficiary
          </h2>
          <p
            id={descriptionId}
            className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground"
          >
            Update the name, category, or bank account for this beneficiary.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          aria-label="Close edit beneficiary dialog"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      <form ref={formRef} noValidate onSubmit={(event) => void submit(event)} className="mt-5 space-y-5">
        {formError ? (
          <FormBanner variant="error">{formError}</FormBanner>
        ) : null}

        <FormField
          id="editBeneficiaryName"
          label="Beneficiary name"
          error={errors.name}
        >
          <Input
            ref={nameInputRef}
            id="editBeneficiaryName"
            name="name"
            autoComplete="off"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              clearFieldError("name");
            }}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={
              errors.name ? "editBeneficiaryName-error" : undefined
            }
            className={inputClass}
          />
        </FormField>

        <FormField
          id="editBeneficiaryCategory"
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
              id="editBeneficiaryCategory"
              name="category"
              value={category}
              onChange={(event) => {
                setCategory(event.target.value);
                clearFieldError("category");
              }}
              aria-invalid={errors.category ? true : undefined}
              aria-describedby={
                errors.category
                  ? "editBeneficiaryCategory-error"
                  : "editBeneficiaryCategory-hint"
              }
              className={cn(inputClass, "appearance-none pr-11")}
            >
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

        <FormField
          id="editBeneficiaryNarration"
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
            id="editBeneficiaryNarration"
            name="narration"
            autoComplete="off"
            maxLength={NARRATION_MAX_LENGTH}
            value={narration}
            onChange={(event) => {
              setNarration(event.target.value);
              clearFieldError("narration");
            }}
            aria-invalid={errors.narration ? true : undefined}
            aria-describedby={
              errors.narration
                ? "editBeneficiaryNarration-error"
                : "editBeneficiaryNarration-hint"
            }
            className={inputClass}
          />
        </FormField>

        <div className="rounded-xl border border-border bg-secondary/20 p-4">
          <div className="flex items-start gap-2.5">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-card text-primary">
              <Landmark className="size-[18px]" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-foreground">
                Bank account
              </h3>
              <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
                Current account: {beneficiary.bankName}{" "}
                <span className="font-mono tracking-[0.06em] tabular-nums">
                  {beneficiary.accountNumberMasked}
                </span>
              </p>
            </div>
          </div>

          <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium text-foreground">
            <input
              type="checkbox"
              checked={changeAccount}
              onChange={(event) => handleChangeAccountToggle(event.target.checked)}
              disabled={pending}
              className="size-4 rounded border-input accent-primary"
            />
            Change bank account
          </label>

          {changeAccount ? (
            <div className="mt-3 space-y-4">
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
                id="editBeneficiaryBank"
                label="Bank"
                error={errors.bankCode}
                hint={
                  banksStatus === "loading"
                    ? "Loading supported banks…"
                    : "Select the bank that holds the new account."
                }
              >
                <div className="relative">
                  <select
                    id="editBeneficiaryBank"
                    name="bankCode"
                    value={bankCode}
                    disabled={banksStatus !== "ready" || pending}
                    onChange={(event) => {
                      clearResolution();
                      setBankCode(event.target.value);
                      clearFieldError("bankCode");
                      clearFieldError("accountNumber");
                    }}
                    aria-invalid={errors.bankCode ? true : undefined}
                    aria-describedby={
                      errors.bankCode
                        ? "editBeneficiaryBank-error"
                        : "editBeneficiaryBank-hint"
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
                id="editBeneficiaryAccountNumber"
                label="Account number"
                error={errors.accountNumber}
                hint="Enter a valid 10-digit account number."
              >
                <Input
                  id="editBeneficiaryAccountNumber"
                  name="accountNumber"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="0123456789"
                  value={accountNumber}
                  onChange={(event) => {
                    clearResolution();
                    setAccountNumber(event.target.value);
                    clearFieldError("accountNumber");
                  }}
                  aria-invalid={errors.accountNumber ? true : undefined}
                  aria-describedby={
                    errors.accountNumber
                      ? "editBeneficiaryAccountNumber-error"
                      : "editBeneficiaryAccountNumber-hint"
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
                  The bank confirms the account name before it is saved.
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
                    {selectedBank ? (
                      <p className="mt-0.5 text-[0.75rem] text-muted-foreground">
                        {selectedBank.name}
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={pending}
            className="h-11 rounded-xl px-5"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={pending}
            className="h-11 rounded-xl px-5 font-semibold"
          >
            {pending ? (
              <>
                <Loader2 className="animate-spin" aria-hidden="true" />
                Saving changes…
              </>
            ) : (
              "Save changes"
            )}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}

function RemoveBeneficiaryDialog({
  beneficiary,
  onClose,
  onDeleted,
}: {
  beneficiary: BeneficiaryDetailView;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  const titleId = "remove-beneficiary-title";
  const descriptionId = "remove-beneficiary-description";

  async function confirmRemove() {
    if (pending) return;
    setPending(true);
    setError(null);
    const response = await requestApiJson<{
      beneficiary?: { id?: string };
    }>(`/api/v1/beneficiaries/${beneficiary.id}`, {
      method: "DELETE",
    });

    if (!response.ok) {
      setPending(false);
      if (response.status === 401) {
        setError(
          "Your session has expired. Sign in again to remove this beneficiary.",
        );
      } else if (response.status === 404) {
        setError("This beneficiary was already removed.");
      } else {
        setError(response.message);
      }
      return;
    }

    setPending(false);
    onDeleted();
  }

  return (
    <DialogFrame
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusRef={cancelButtonRef}
      pending={pending}
      onClose={onClose}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id={titleId}
            className="font-display text-xl font-semibold tracking-[-0.02em] text-foreground"
          >
            Remove beneficiary?
          </h2>
          <p
            id={descriptionId}
            className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground"
          >
            This removes {beneficiary.name} from your saved beneficiaries. Past
            transfers stay in your history. This cannot be undone.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          aria-label="Close remove beneficiary dialog"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      {beneficiary.linkedRule ? (
        <div className="mt-4 rounded-xl border border-warning/25 bg-warning-muted px-4 py-3 text-[0.8125rem] leading-relaxed text-warning">
          This beneficiary is linked to the split rule{" "}
          <span className="font-semibold">{beneficiary.linkedRule.name}</span>.
          Delete or reconfigure the rule before removing this beneficiary.
        </div>
      ) : null}

      {error ? (
        <div className="mt-4">
          <FormBanner variant="error">{error}</FormBanner>
        </div>
      ) : null}

      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button
          ref={cancelButtonRef}
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={pending}
          className="h-11 rounded-xl px-5"
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="destructive"
          onClick={() => void confirmRemove()}
          disabled={pending}
          className="h-11 rounded-xl px-5 font-semibold"
        >
          {pending ? (
            <>
              <Loader2 className="animate-spin" aria-hidden="true" />
              Removing beneficiary…
            </>
          ) : (
            "Remove beneficiary"
          )}
        </Button>
      </div>
    </DialogFrame>
  );
}

export function BeneficiaryActions({
  beneficiary,
}: {
  beneficiary: BeneficiaryDetailView;
}) {
  const router = useRouter();
  const [openDialog, setOpenDialog] = useState<DialogKind | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const editTriggerRef = useRef<HTMLButtonElement>(null);
  const removeTriggerRef = useRef<HTMLButtonElement>(null);

  const closeEditDialog = useCallback(() => {
    setOpenDialog(null);
    editTriggerRef.current?.focus();
  }, []);

  const closeRemoveDialog = useCallback(() => {
    setOpenDialog(null);
    removeTriggerRef.current?.focus();
  }, []);

  function showDialog(kind: DialogKind) {
    setNotice(null);
    setOpenDialog(kind);
  }

  function handleUpdated() {
    setOpenDialog(null);
    setNotice("Beneficiary updated.");
    editTriggerRef.current?.focus();
    router.refresh();
  }

  function handleDeleted() {
    setOpenDialog(null);
    router.push("/beneficiaries");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3 sm:items-end">
      <div className="flex flex-wrap gap-2.5">
        <Button
          ref={editTriggerRef}
          type="button"
          variant="outline"
          onClick={() => showDialog("edit")}
          className="h-11 rounded-xl px-4"
        >
          <Pencil aria-hidden="true" />
          Edit beneficiary
        </Button>
        <Button
          ref={removeTriggerRef}
          type="button"
          variant="destructive"
          onClick={() => showDialog("remove")}
          className="h-11 rounded-xl px-4"
        >
          <Trash2 aria-hidden="true" />
          Remove beneficiary
        </Button>
      </div>
      {notice ? (
        <p
          role="status"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-success"
        >
          <CheckCircle2 className="size-4" aria-hidden="true" />
          {notice}
        </p>
      ) : null}

      {openDialog === "edit" ? (
        <EditBeneficiaryDialog
          key={beneficiary.updatedAt}
          beneficiary={beneficiary}
          onClose={closeEditDialog}
          onUpdated={handleUpdated}
        />
      ) : null}
      {openDialog === "remove" ? (
        <RemoveBeneficiaryDialog
          beneficiary={beneficiary}
          onClose={closeRemoveDialog}
          onDeleted={handleDeleted}
        />
      ) : null}
    </div>
  );
}
