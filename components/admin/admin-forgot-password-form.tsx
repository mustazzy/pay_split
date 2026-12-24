"use client";

import { useState } from "react";
import { MailCheck } from "lucide-react";
import {
  AuthFooter,
  AuthHeading,
  FormBanner,
  SubmitButton,
  TextField,
} from "@/components/auth/form-controls";
import { ButtonLink } from "@/components/ui/button-link";
import {
  fieldErrors,
  forgotPasswordSchema,
  readApiError,
} from "@/lib/auth/validation";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";

export function AdminForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setError(fieldErrors(parsed.error).email);
      focusFirstInvalid();
      return;
    }
    setError(undefined);
    setFormError(null);
    setPending(true);
    try {
      const res = await fetch("/api/v1/admin/auth/forgot-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        if (res.status === 429) {
          setFormError(
            "Too many reset requests. Wait a moment, then try again.",
          );
        } else {
          setFormError(
            readApiError(body).message ??
              "We couldn't send the reset email. Please try again.",
          );
        }
        return;
      }
      setSentTo(parsed.data.email);
    } catch {
      setFormError(
        "We couldn't reach PaySplit. Check your connection and try again.",
      );
    } finally {
      setPending(false);
    }
  }

  if (sentTo) {
    return (
      <div>
        <div className="mb-5 inline-flex size-12 items-center justify-center rounded-2xl bg-accent text-primary">
          <MailCheck className="size-6" aria-hidden="true" />
        </div>
        <AuthHeading
          title="Check your inbox"
          description={
            <>
              If <span className="font-medium text-foreground">{sentTo}</span>{" "}
              belongs to an administrator, we have sent a link to reset the
              admin password. The link expires in one hour.
            </>
          }
        />
        <ButtonLink
          href="/admin/sign-in"
          className="h-12 w-full rounded-xl text-[0.95rem] font-semibold"
        >
          Back to admin sign in
        </ButtonLink>
        <AuthFooter
          prompt="Still stuck?"
          linkLabel="Try another email"
          href="/admin/forgot-password"
        />
      </div>
    );
  }

  return (
    <div>
      <AuthHeading
        eyebrow="PaySplit admin"
        title="Reset your admin password"
        description="Enter the email address for your administrator account and we will send a secure reset link."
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
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            setError(undefined);
            setFormError(null);
          }}
          error={error}
          disabled={pending}
        />

        <SubmitButton pending={pending} pendingLabel="Sending reset link…">
          Send reset link
        </SubmitButton>
      </form>

      <AuthFooter
        prompt="Remembered your password?"
        linkLabel="Back to admin sign in"
        href="/admin/sign-in"
      />
    </div>
  );
}
