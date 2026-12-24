"use client";

import { useState } from "react";
import Link from "next/link";
import { KeyRound, ShieldAlert } from "lucide-react";
import {
  AuthHeading,
  FormBanner,
  PasswordField,
  PasswordRules,
  SubmitButton,
} from "@/components/auth/form-controls";
import { ButtonLink } from "@/components/ui/button-link";
import {
  fieldErrors,
  readApiError,
  resetPasswordSchema,
} from "@/lib/auth/validation";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";

export function ResetPasswordForm({
  token,
  signInHref = "/sign-in",
  forgotHref = "/forgot-password",
}: {
  token: string;
  signInHref?: string;
  forgotHref?: string;
}) {
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<{
    newPassword?: string;
    confirmPassword?: string;
  }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [invalidLink, setInvalidLink] = useState(false);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = resetPasswordSchema.safeParse({
      newPassword,
      confirmPassword,
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      focusFirstInvalid();
      return;
    }
    setErrors({});
    setFormError(null);
    setPending(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          newPassword: parsed.data.newPassword,
          token,
        }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        setDone(true);
        return;
      }
      const apiError = readApiError(body);
      if (apiError.code === "INVALID_TOKEN") {
        setInvalidLink(true);
        return;
      }
      if (res.status === 429) {
        setFormError("Too many attempts. Wait a moment, then try again.");
      } else {
        setFormError(
          apiError.message ?? "We couldn't reset your password. Please try again.",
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

  if (invalidLink) {
    return <InvalidResetLink expired forgotHref={forgotHref} signInHref={signInHref} />;
  }

  if (done) {
    return (
      <div>
        <div className="mb-5 inline-flex size-12 items-center justify-center rounded-2xl bg-accent text-primary">
          <KeyRound className="size-6" aria-hidden="true" />
        </div>
        <AuthHeading
          title="Password updated"
          description="Your password is set and any older sessions have been signed out. Sign in with your new password."
        />
        <ButtonLink
          href={signInHref}
          className="h-12 w-full rounded-xl text-[0.95rem] font-semibold"
        >
          Sign in
        </ButtonLink>
      </div>
    );
  }

  return (
    <div>
      <AuthHeading
        title="Choose a new password"
        description="Pick a password you haven't used before. You'll use it to sign in from now on."
      />

      <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-5">
        {formError ? <FormBanner variant="error">{formError}</FormBanner> : null}

        <PasswordField
          id="newPassword"
          name="newPassword"
          label="New password"
          autoComplete="new-password"
          placeholder="Enter a new password"
          value={newPassword}
          onChange={(event) => {
            setNewPassword(event.target.value);
            setErrors((current) => ({
              ...current,
              newPassword: undefined,
              confirmPassword: undefined,
            }));
            setFormError(null);
          }}
          onBlur={() => {
            const parsed = resetPasswordSchema.safeParse({
              newPassword,
              confirmPassword,
            });
            if (!parsed.success) {
              const fields = fieldErrors(parsed.error);
              setErrors((current) => ({
                ...current,
                newPassword: fields.newPassword,
              }));
            }
          }}
          error={errors.newPassword}
          aria-invalid={errors.newPassword ? true : undefined}
        />

        <PasswordField
          id="confirmPassword"
          name="confirmPassword"
          label="Confirm new password"
          autoComplete="new-password"
          placeholder="Re-enter your new password"
          value={confirmPassword}
          onChange={(event) => {
            setConfirmPassword(event.target.value);
            setErrors((current) => ({
              ...current,
              confirmPassword: undefined,
            }));
            setFormError(null);
          }}
          onBlur={() => {
            const parsed = resetPasswordSchema.safeParse({
              newPassword,
              confirmPassword,
            });
            if (!parsed.success) {
              const fields = fieldErrors(parsed.error);
              setErrors((current) => ({
                ...current,
                confirmPassword: fields.confirmPassword,
              }));
            } else {
              setErrors((current) => ({
                ...current,
                confirmPassword: undefined,
              }));
            }
          }}
          error={errors.confirmPassword}
          aria-invalid={errors.confirmPassword ? true : undefined}
        />

        <PasswordRules
          password={newPassword}
          confirmPassword={confirmPassword}
        />

        <SubmitButton pending={pending} pendingLabel="Updating password…">
          Update password
        </SubmitButton>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        <Link
          href={signInHref}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Back to sign in
        </Link>
      </p>
    </div>
  );
}

export function InvalidResetLink({
  expired = false,
  signInHref = "/sign-in",
  forgotHref = "/forgot-password",
}: {
  expired?: boolean;
  signInHref?: string;
  forgotHref?: string;
}) {
  return (
    <div>
      <div className="mb-5 inline-flex size-12 items-center justify-center rounded-2xl bg-destructive/[0.08] text-destructive">
        <ShieldAlert className="size-6" aria-hidden="true" />
      </div>
      <AuthHeading
        title={expired ? "This reset link can't be used" : "Open the link from your email"}
        description={
          expired
            ? "The link is invalid, expired or has already been used. Request a fresh one to reset your password."
            : "This page needs the reset link we emailed you. Open that link, or request a new one if it has expired."
        }
      />
      <div className="space-y-3">
        <ButtonLink
          href={forgotHref}
          className="h-12 w-full rounded-xl text-[0.95rem] font-semibold"
        >
          Request a new link
        </ButtonLink>
        <ButtonLink
          href={signInHref}
          variant="outline"
          className="h-12 w-full rounded-xl text-[0.95rem]"
        >
          Back to sign in
        </ButtonLink>
      </div>
    </div>
  );
}
