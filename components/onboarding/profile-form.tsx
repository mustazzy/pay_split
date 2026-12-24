"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ChevronDown } from "lucide-react";
import {
  AuthHeading,
  FormBanner,
  FormField,
  SubmitButton,
  inputClass,
} from "@/components/auth/form-controls";
import { Button } from "@/components/ui/button";
import { ButtonAnchor } from "@/components/ui/button-link";
import { Input } from "@/components/ui/input";
import {
  fieldErrors,
  readApiError,
} from "@/lib/auth/validation";
import { cn } from "@/lib/utils";
import {
  SUPPORTED_COUNTRIES,
  countryLabel,
  getCountry,
  validatePhoneForCountry,
} from "@/lib/profile/countries";
import { profileUpdateSchema } from "@/lib/profile/validation";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";
import { onboardingCardClass } from "@/lib/ui/surfaces";

interface SavedProfile {
  countryCode: string | null;
  countryName: string | null;
  phone: string | null;
  phoneE164: string | null;
  complete: boolean;
}

type FieldName = "countryCode" | "phone";
type FieldErrors = Partial<Record<FieldName, string>>;

const cardClass = onboardingCardClass;

export function ProfileForm({
  initialCountryCode = null,
  initialPhone = null,
  initialComplete = false,
  variant = "onboarding",
}: {
  firstName?: string;
  initialCountryCode?: string | null;
  initialPhone?: string | null;
  initialComplete?: boolean;
  variant?: "onboarding" | "settings";
}) {
  const isSettings = variant === "settings";
  const router = useRouter();
  const [countryCode, setCountryCode] = useState(initialCountryCode ?? "");
  const [phone, setPhone] = useState(initialPhone ?? "");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [savedProfile, setSavedProfile] = useState<SavedProfile | null>(null);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();
  // Keep the completion panel visible after router.refresh() flips the
  // server-provided initialComplete flag for this same mounted screen.
  const [startedIncomplete] = useState(!initialComplete);

  const selectedCountry = getCountry(countryCode);
  const showCompletion =
    !isSettings && startedIncomplete && justSaved && savedProfile;

  function validatePhoneValue(code: string, value: string): string | undefined {
    const trimmed = value.trim();
    if (!trimmed) return "Phone number is required";
    if (!getCountry(code)) return "Select your country first.";
    const check = validatePhoneForCountry(code, trimmed);
    return check.ok ? undefined : check.error;
  }

  function handleCountryChange(value: string) {
    setCountryCode(value);
    setFormError(null);
    setJustSaved(false);
    setErrors((current) => {
      const next: FieldErrors = { ...current, countryCode: undefined };
      if (phone.trim()) {
        next.phone = validatePhoneValue(value, phone);
      }
      return next;
    });
  }

  function handlePhoneChange(value: string) {
    setPhone(value);
    setFormError(null);
    setJustSaved(false);
    setErrors((current) => ({ ...current, phone: undefined }));
  }

  function handleBlur(name: FieldName) {
    if (name === "countryCode") {
      const message = countryCode ? undefined : "Select your country";
      setErrors((current) => ({ ...current, countryCode: message }));
      return;
    }
    const message = validatePhoneValue(countryCode, phone);
    setErrors((current) => ({ ...current, phone: message }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = profileUpdateSchema.safeParse({ countryCode, phone });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      setFormError("Please check the highlighted fields.");
      focusFirstInvalid();
      return;
    }
    setErrors({});
    setFormError(null);
    setPending(true);
    try {
      const res = await fetch("/api/v1/profile", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { profile?: SavedProfile };
      } | null;
      if (!res.ok) {
        const apiError = readApiError(body);
        if (apiError.fields) {
          setErrors(apiError.fields as FieldErrors);
          focusFirstInvalid();
        }
        if (res.status === 401) {
          setFormError(
            "Your session has expired. Sign in again to save your profile.",
          );
        } else {
          setFormError(
            apiError.message ?? "We couldn't save your profile. Please try again.",
          );
        }
        return;
      }
      const profile = body?.data?.profile;
      if (!profile) {
        setFormError("We couldn't save your profile. Please try again.");
        return;
      }
      setSavedProfile(profile);
      setJustSaved(true);
      if (profile.countryCode) setCountryCode(profile.countryCode);
      if (profile.phone) setPhone(profile.phone);
      // Profile completion unlocks identity verification. Clear the App Router
      // client cache so revisiting onboarding pages renders fresh server data.
      router.refresh();
    } catch {
      setFormError(
        "We couldn't reach PaySplit. Check your connection and try again.",
      );
    } finally {
      setPending(false);
    }
  }

  if (showCompletion && savedProfile) {
    const countryName =
      savedProfile.countryName ??
      getCountry(savedProfile.countryCode)?.name ??
      savedProfile.countryCode;
    return (
      <section className={cardClass}>
        <div className="mb-5 inline-flex size-12 items-center justify-center rounded-2xl bg-success-muted text-success">
          <CheckCircle2 className="size-6" aria-hidden="true" />
        </div>
        <h1 className="font-display text-[2.1rem] leading-[1.08] font-semibold tracking-[-0.03em] text-foreground sm:text-[2.35rem]">
          Profile saved
        </h1>
        <p className="mt-2.5 text-[0.975rem] leading-relaxed text-muted-foreground">
          We&apos;ll use these details to apply the right verification steps to
          your account.
        </p>

        <dl className="mt-6 divide-y divide-border/70 rounded-2xl border border-border/80 bg-secondary/35 px-4">
          <div className="flex items-center justify-between gap-4 py-3.5">
            <dt className="text-sm text-muted-foreground">Country</dt>
            <dd className="text-sm font-medium text-foreground">{countryName}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-3.5">
            <dt className="text-sm text-muted-foreground">Phone number</dt>
            <dd className="text-sm font-medium tabular-nums text-foreground">
              {savedProfile.phone ?? savedProfile.phoneE164}
            </dd>
          </div>
        </dl>
        {savedProfile.phoneE164 &&
        savedProfile.phone &&
        savedProfile.phone !== savedProfile.phoneE164 ? (
          <p className="mt-2.5 text-[0.8125rem] text-muted-foreground">
            Saved for verification as{" "}
            <span className="font-medium tabular-nums text-foreground">
              {savedProfile.phoneE164}
            </span>
            .
          </p>
        ) : null}

        <div className="mt-6 space-y-3">
          <ButtonAnchor
            href="/dashboard"
            className="h-12 w-full rounded-xl text-[0.95rem] font-semibold"
          >
            Go to dashboard
          </ButtonAnchor>
          <Button
            type="button"
            variant="outline"
            onClick={() => setJustSaved(false)}
            className="h-12 w-full rounded-xl text-[0.95rem]"
          >
            Edit details
          </Button>
        </div>

        <p className="mt-5 text-center text-[0.8125rem] leading-relaxed text-muted-foreground">
          Next is identity verification. Your dashboard shows what&apos;s left
          to unlock your salary account.
        </p>
      </section>
    );
  }

  return (
    <section
      id={isSettings ? "profile" : undefined}
      aria-labelledby={isSettings ? "profile-heading" : undefined}
      className={cn(cardClass, isSettings && "scroll-mt-24")}
    >
      {isSettings ? (
        <div className="mb-6">
          <p className="text-[0.8125rem] font-medium text-muted-foreground">
            Profile
          </p>
          <h2
            id="profile-heading"
            className="mt-1 font-display text-xl font-semibold tracking-[-0.02em] text-foreground sm:text-[1.375rem]"
          >
            Profile details
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
            Update the country and phone number linked to your PaySplit
            account. Changing these details can change which identity checks
            apply.
          </p>
        </div>
      ) : (
        <AuthHeading
          eyebrow={
            initialComplete ? "Account profile" : "Step 2 of 3 · Profile"
          }
          title={initialComplete ? "Profile details" : "Set up your profile"}
          description={
            initialComplete
              ? "Update the country and phone number linked to your PaySplit account."
              : "Choose where you're based and add a phone number we can reach. This sets the right identity checks for your market."
          }
        />
      )}

      <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-5">
        {formError ? <FormBanner variant="error">{formError}</FormBanner> : null}
        {justSaved && (initialComplete || isSettings) ? (
          <FormBanner variant="success">
            Profile saved. Your country and phone number are up to date.
          </FormBanner>
        ) : null}

        <FormField
          id="countryCode"
          label="Country"
          error={errors.countryCode}
          hint="Select the country where you live and will verify your identity."
        >
          <div className="relative">
            <select
              id="countryCode"
              name="countryCode"
              value={countryCode}
              onChange={(event) => handleCountryChange(event.target.value)}
              onBlur={() => handleBlur("countryCode")}
              aria-invalid={errors.countryCode ? true : undefined}
              aria-describedby={
                errors.countryCode
                  ? "countryCode-error"
                  : "countryCode-hint"
              }
              className={cn(
                inputClass,
                "appearance-none pr-11",
                !countryCode && "text-muted-foreground",
              )}
            >
              <option value="" disabled>
                Select your country
              </option>
              {SUPPORTED_COUNTRIES.map((country) => (
                <option key={country.code} value={country.code}>
                  {countryLabel(country)}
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
          id="phone"
          label="Phone number"
          error={errors.phone}
          hint={
            selectedCountry
              ? `Use the format you'd dial locally, or include ${selectedCountry.dialCode}.`
              : "Choose your country first, then enter your phone number."
          }
        >
          <div className="flex items-stretch gap-2">
            <span
              aria-hidden="true"
              className="inline-flex h-12 min-w-[4.75rem] shrink-0 items-center justify-center rounded-xl border border-input bg-secondary/60 px-3 text-sm font-medium tabular-nums text-foreground"
            >
              {selectedCountry?.dialCode ?? "+"}
            </span>
            <Input
              id="phone"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder={
                selectedCountry ? selectedCountry.example : "Enter your phone number"
              }
              value={phone}
              onChange={(event) => handlePhoneChange(event.target.value)}
              onBlur={() => handleBlur("phone")}
              aria-invalid={errors.phone ? true : undefined}
              aria-describedby={
                errors.phone ? "phone-error" : "phone-hint"
              }
              className={cn(inputClass, "flex-1")}
            />
          </div>
        </FormField>

        <SubmitButton
          pending={pending}
          pendingLabel="Saving profile…"
          className={isSettings ? "sm:w-auto sm:min-w-40 sm:px-6" : undefined}
        >
          {isSettings ? "Save changes" : "Save and continue"}
        </SubmitButton>
      </form>

      <p className="mt-5 text-[0.8125rem] leading-relaxed text-muted-foreground">
        {isSettings
          ? "Your saved verification status is kept when you update these details. PaySplit will apply the identity checks that match your selected country."
          : "We only use your phone number for account and verification updates. You can change these details later."}
      </p>
    </section>
  );
}
