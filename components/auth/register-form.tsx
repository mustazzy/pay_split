"use client";

import { useState } from "react";
import { MailCheck } from "lucide-react";
import {
  AuthFooter,
  AuthHeading,
  FormBanner,
  PasswordField,
  PasswordRules,
  SubmitButton,
  TextField,
} from "@/components/auth/form-controls";
import { ButtonLink } from "@/components/ui/button-link";
import {
  fieldErrors,
  readApiError,
  registerSchema,
  type RegisterInput,
} from "@/lib/auth/validation";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";

const EMPTY: RegisterInput = {
  firstName: "",
  lastName: "",
  email: "",
  password: "",
  confirmPassword: "",
};

type FieldName = keyof RegisterInput;

function fieldError(name: FieldName, values: RegisterInput): string | undefined {
  const parsed = registerSchema.safeParse(values);
  if (parsed.success) return undefined;
  const issue = parsed.error.issues.find(
    (item) => String(item.path[0] ?? "") === name,
  );
  return issue?.message;
}

export function RegisterForm() {
  const [values, setValues] = useState<RegisterInput>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  function update(name: FieldName, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => {
      const next = { ...current };
      delete next[name];
      if (name === "password") delete next.confirmPassword;
      return next;
    });
    setFormError(null);
  }

  function blur(name: FieldName) {
    const message = fieldError(name, values);
    setErrors((current) => {
      const next = { ...current };
      if (message) next[name] = message;
      else delete next[name];
      return next;
    });
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = registerSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      setFormError("Please check the highlighted fields.");
      focusFirstInvalid();
      return;
    }

    setPending(true);
    setFormError(null);
    try {
      const res = await fetch("/api/v1/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const apiError = readApiError(body);
        if (apiError.fields) {
          setErrors(apiError.fields);
          focusFirstInvalid();
        }
        setFormError(
          apiError.message ?? "We couldn't create your account. Please try again.",
        );
        return;
      }
      setRegisteredEmail(parsed.data.email);
    } catch {
      setFormError(
        "We couldn't reach PaySplit. Check your connection and try again.",
      );
    } finally {
      setPending(false);
    }
  }

  if (registeredEmail) {
    return (
      <div>
        <div className="mb-5 inline-flex size-12 items-center justify-center rounded-2xl bg-accent text-primary">
          <MailCheck className="size-6" aria-hidden="true" />
        </div>
        <AuthHeading
          title="Check your inbox"
          description={
            <>
              We sent a verification link to{" "}
              <span className="font-medium break-all text-foreground">
                {registeredEmail}
              </span>
              . Open it to activate your account. The link expires in 1 hour.
            </>
          }
        />
        <div className="space-y-3">
          <ButtonLink
            href={`/verify-email?email=${encodeURIComponent(registeredEmail)}`}
            className="h-12 w-full rounded-xl text-[0.95rem] font-semibold"
          >
            Didn&apos;t get it? Resend email
          </ButtonLink>
          <ButtonLink
            href="/sign-in"
            variant="outline"
            className="h-12 w-full rounded-xl text-[0.95rem]"
          >
            Back to sign in
          </ButtonLink>
        </div>
        <p className="mt-6 text-center text-[0.8125rem] leading-relaxed text-muted-foreground">
          Check your spam folder if it hasn&apos;t arrived in a few minutes.
        </p>
      </div>
    );
  }

  return (
    <div>
      <AuthHeading
        title="Create your account"
        description="Start splitting your salary with intent. It takes about a minute."
      />

      <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-5">
        {formError ? <FormBanner variant="error">{formError}</FormBanner> : null}

        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            id="firstName"
            name="firstName"
            label="First name"
            autoComplete="given-name"
            placeholder="Ada"
            value={values.firstName}
            onChange={(event) => update("firstName", event.target.value)}
            onBlur={() => blur("firstName")}
            error={errors.firstName}
            aria-invalid={errors.firstName ? true : undefined}
          />
          <TextField
            id="lastName"
            name="lastName"
            label="Last name"
            autoComplete="family-name"
            placeholder="Lovelace"
            value={values.lastName}
            onChange={(event) => update("lastName", event.target.value)}
            onBlur={() => blur("lastName")}
            error={errors.lastName}
            aria-invalid={errors.lastName ? true : undefined}
          />
        </div>

        <TextField
          id="email"
          name="email"
          type="email"
          label="Email address"
          autoComplete="email"
          inputMode="email"
          placeholder="you@example.com"
          value={values.email}
          onChange={(event) => update("email", event.target.value)}
          onBlur={() => blur("email")}
          error={errors.email}
          aria-invalid={errors.email ? true : undefined}
        />

        <PasswordField
          id="password"
          name="password"
          label="Password"
          autoComplete="new-password"
          placeholder="Create a password"
          value={values.password}
          onChange={(event) => update("password", event.target.value)}
          onBlur={() => blur("password")}
          error={errors.password}
          aria-invalid={errors.password ? true : undefined}
        />

        <PasswordField
          id="confirmPassword"
          name="confirmPassword"
          label="Confirm password"
          autoComplete="new-password"
          placeholder="Re-enter your password"
          value={values.confirmPassword}
          onChange={(event) => update("confirmPassword", event.target.value)}
          onBlur={() => blur("confirmPassword")}
          error={errors.confirmPassword}
          aria-invalid={errors.confirmPassword ? true : undefined}
        />

        <PasswordRules
          password={values.password}
          confirmPassword={values.confirmPassword}
        />

        <SubmitButton pending={pending} pendingLabel="Creating account…">
          Create account
        </SubmitButton>
      </form>

      <p className="mt-5 text-[0.8125rem] leading-relaxed text-muted-foreground">
        By creating an account you agree to use PaySplit responsibly and keep
        your sign-in details private.
      </p>

      <AuthFooter
        prompt="Already have an account?"
        linkLabel="Sign in"
        href="/sign-in"
      />
    </div>
  );
}
