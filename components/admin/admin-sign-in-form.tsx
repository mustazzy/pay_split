"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AuthFooter,
  AuthHeading,
  FormBanner,
  PasswordField,
  SubmitButton,
  TextField,
} from "@/components/auth/form-controls";
import {
  fieldErrors,
  readApiError,
  signInSchema,
  type SignInInput,
} from "@/lib/auth/validation";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";

type FieldName = keyof SignInInput;

export function AdminSignInForm() {
  const router = useRouter();
  const [values, setValues] = useState<SignInInput>({ email: "", password: "" });
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  function update(name: FieldName, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: undefined }));
    setFormError(null);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = signInSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      focusFirstInvalid();
      return;
    }
    setErrors({});
    setFormError(null);
    setPending(true);
    try {
      const res = await fetch("/api/v1/admin/auth/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        router.push("/admin");
        router.refresh();
        return;
      }
      const apiError = readApiError(body);
      if (res.status === 429) {
        setFormError(
          "Too many sign-in attempts. Wait a moment, then try again.",
        );
      } else if (res.status === 401 || res.status === 403) {
        setFormError(
          "That email and password don't match an admin account. Check them and try again.",
        );
      } else {
        setFormError(
          apiError.message ??
            "We couldn't sign you in to the admin console. Please try again.",
        );
      }
    } catch {
      setFormError(
        "We couldn't reach PaySplit. Check your connection and try again.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <AuthHeading
        eyebrow="PaySplit admin"
        title="Admin sign in"
        description="Use your PaySplit administrator credentials to open the admin console."
      />

      <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-5">
        {formError ? <FormBanner variant="error">{formError}</FormBanner> : null}

        <TextField
          id="email"
          name="email"
          type="email"
          label="Work email"
          autoComplete="email"
          autoFocus
          value={values.email}
          onChange={(event) => update("email", event.target.value)}
          error={errors.email}
          disabled={pending}
        />

        <PasswordField
          id="password"
          name="password"
          label="Password"
          autoComplete="current-password"
          value={values.password}
          onChange={(event) => update("password", event.target.value)}
          error={errors.password}
          disabled={pending}
          action={
            <a
              href="/admin/forgot-password"
              className="text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              Forgot password?
            </a>
          }
        />

        <SubmitButton pending={pending} pendingLabel="Signing in…">
          Sign in to admin
        </SubmitButton>
      </form>

      <AuthFooter
        prompt="Not an administrator?"
        linkLabel="Go to customer sign in"
        href="/sign-in"
      />
    </div>
  );
}
