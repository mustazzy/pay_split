"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  FormBanner,
  FormField,
  SubmitButton,
  TextField,
  inputClass,
} from "@/components/auth/form-controls";
import { Input } from "@/components/ui/input";
import { adminProfileUpdateSchema } from "@/lib/admin/validation";
import { fieldErrors, readApiError } from "@/lib/auth/validation";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";
import { settingsCardClass } from "@/lib/ui/surfaces";
import { cn } from "@/lib/utils";

type FieldName = "firstName" | "lastName" | "phone";
type FieldErrors = Partial<Record<FieldName, string>>;

export function AdminProfileForm({
  initialFirstName,
  initialLastName,
  initialPhone,
  email,
}: {
  initialFirstName: string;
  initialLastName: string;
  initialPhone: string | null;
  email: string;
}) {
  const router = useRouter();
  const [firstName, setFirstName] = useState(initialFirstName);
  const [lastName, setLastName] = useState(initialLastName);
  const [phone, setPhone] = useState(initialPhone ?? "");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  function clearFeedback(field: FieldName) {
    setErrors((current) => ({ ...current, [field]: undefined }));
    setFormError(null);
    setSuccess(null);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = adminProfileUpdateSchema.safeParse({
      firstName,
      lastName,
      phone,
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error) as FieldErrors);
      setFormError("Please check the highlighted fields.");
      focusFirstInvalid();
      return;
    }

    setErrors({});
    setFormError(null);
    setSuccess(null);
    setPending(true);
    try {
      const response = await fetch("/api/v1/admin/profile", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        const apiError = readApiError(body);
        if (apiError.fields) {
          setErrors(apiError.fields as FieldErrors);
          focusFirstInvalid();
        }
        setFormError(
          response.status === 401
            ? "Your session has expired. Sign in again to update your profile."
            : apiError.message ??
                "We couldn't save your profile. Please try again.",
        );
        return;
      }

      setPhone(parsed.data.phone);
      setSuccess("Admin profile updated.");
      router.refresh();
    } catch {
      setFormError(
        "We couldn't reach PaySplit. Check your connection and try again.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      aria-labelledby="admin-profile-heading"
      className={settingsCardClass}
    >
      <p className="text-[0.8125rem] font-medium text-muted-foreground">
        Profile
      </p>
      <h2
        id="admin-profile-heading"
        className="mt-1 font-display text-xl font-semibold tracking-[-0.02em] text-foreground sm:text-[1.375rem]"
      >
        Admin profile
      </h2>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
        Keep the name and phone number on your administrator account up to
        date. Changes are recorded in the audit log.
      </p>

      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        className="mt-5 space-y-5"
      >
        {formError ? <FormBanner variant="error">{formError}</FormBanner> : null}
        {success ? <FormBanner variant="success">{success}</FormBanner> : null}

        <FormField
          id="admin-email"
          label="Email"
          hint="Email changes are not available from the admin console."
        >
          <Input
            id="admin-email"
            name="email"
            type="email"
            value={email}
            readOnly
            disabled
            className={cn(inputClass, "bg-muted/60 text-muted-foreground")}
          />
        </FormField>

        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            id="firstName"
            name="firstName"
            label="First name"
            autoComplete="given-name"
            value={firstName}
            onChange={(event) => {
              setFirstName(event.target.value);
              clearFeedback("firstName");
            }}
            error={errors.firstName}
            disabled={pending}
          />
          <TextField
            id="lastName"
            name="lastName"
            label="Last name"
            autoComplete="family-name"
            value={lastName}
            onChange={(event) => {
              setLastName(event.target.value);
              clearFeedback("lastName");
            }}
            error={errors.lastName}
            disabled={pending}
          />
        </div>

        <TextField
          id="phone"
          name="phone"
          type="tel"
          label="Phone number"
          autoComplete="tel"
          hint="Include the country code, for example +234 801 234 5678."
          value={phone}
          onChange={(event) => {
            setPhone(event.target.value);
            clearFeedback("phone");
          }}
          error={errors.phone}
          disabled={pending}
        />

        <SubmitButton
          pending={pending}
          pendingLabel="Saving profile…"
          className="sm:w-auto sm:px-6"
        >
          Save profile
        </SubmitButton>
      </form>
    </section>
  );
}
