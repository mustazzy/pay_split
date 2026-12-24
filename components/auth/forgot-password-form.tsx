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
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import {
  fieldErrors,
  forgotPasswordSchema,
  readApiError,
} from "@/lib/auth/validation";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";

export function ForgotPasswordForm() {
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
      const res = await fetch("/api/auth/request-password-reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: parsed.data.email,
          redirectTo: `${window.location.origin}/reset-password`,
        }),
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
              If an account exists for{" "}
              <span className="font-medium break-all text-foreground">
                {sentTo}
              </span>
              , we sent a link to reset your password. It expires in 1 hour.
            </>
          }
        />
        <div className="space-y-3">
          <ButtonLink
            href="/sign-in"
            className="h-12 w-full rounded-xl text-[0.95rem] font-semibold"
          >
            Back to sign in
          </ButtonLink>
          <Button
            type="button"
            variant="outline"
            onClick={() => setSentTo(null)}
            className="h-12 w-full rounded-xl text-[0.95rem]"
          >
            Use a different email
          </Button>
        </div>
        <p className="mt-6 text-center text-[0.8125rem] leading-relaxed text-muted-foreground">
          Didn&apos;t get it? Check your spam folder, or try again in a minute.
        </p>
      </div>
    );
  }

  return (
    <div>
      <AuthHeading
        title="Reset your password"
        description="Enter the email linked to your PaySplit account and we'll send a secure reset link."
      />

      <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-5">
        {formError ? <FormBanner variant="error">{formError}</FormBanner> : null}

        <TextField
          id="email"
          name="email"
          type="email"
          label="Email address"
          autoComplete="email"
          inputMode="email"
          placeholder="you@example.com"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            setError(undefined);
            setFormError(null);
          }}
          onBlur={() => {
            const parsed = forgotPasswordSchema.safeParse({ email });
            if (!parsed.success) {
              setError(fieldErrors(parsed.error).email);
            }
          }}
          error={error}
          aria-invalid={error ? true : undefined}
        />

        <SubmitButton pending={pending} pendingLabel="Sending link…">
          Send reset link
        </SubmitButton>
      </form>

      <AuthFooter
        prompt="Remembered it?"
        linkLabel="Back to sign in"
        href="/sign-in"
      />
    </div>
  );
}
