"use client";

import { useState } from "react";
import { Lock } from "lucide-react";
import {
  FormBanner,
  PasswordField,
  PasswordRules,
  SubmitButton,
} from "@/components/auth/form-controls";
import { changePasswordSchema, fieldErrors, readApiError } from "@/lib/auth/validation";
import { settingsCardClass } from "@/lib/ui/surfaces";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";
import { cn } from "@/lib/utils";

type FieldName = "currentPassword" | "newPassword" | "confirmPassword";
type FieldErrors = Partial<Record<FieldName, string>>;

export function SecurityPasswordCard({
  endpoint = "/api/v1/profile/password",
}: {
  endpoint?: string;
} = {}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [revokeOtherSessions, setRevokeOtherSessions] = useState(true);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  function clearFieldError(field: FieldName) {
    setErrors((current) => ({ ...current, [field]: undefined }));
    setFormError(null);
    setSuccess(null);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSuccess(null);
    const parsed = changePasswordSchema.safeParse({
      currentPassword,
      newPassword,
      confirmPassword,
      revokeOtherSessions,
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error) as FieldErrors);
      setFormError("Please check the highlighted fields.");
      focusFirstInvalid();
      return;
    }

    setErrors({});
    setFormError(null);
    setPending(true);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = (await response.json().catch(() => null)) as {
        data?: { changed?: boolean; otherSessionsRevoked?: boolean };
        error?: unknown;
      } | null;
      if (!response.ok) {
        const apiError = readApiError(body);
        if (apiError.fields) {
          setErrors(apiError.fields as FieldErrors);
          focusFirstInvalid();
        }
        if (response.status === 401) {
          setFormError(
            "Your session has expired. Sign in again to change your password.",
          );
        } else if (response.status === 429) {
          setFormError(
            apiError.message ??
              "Too many password attempts. Please wait a moment and try again.",
          );
        } else {
          setFormError(
            apiError.message ??
              "We couldn't update your password. Please try again.",
          );
        }
        return;
      }

      if (!body?.data?.changed) {
        setFormError(
          "We couldn't update your password. Please try again.",
        );
        return;
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setSuccess(
        parsed.data.revokeOtherSessions
          ? "Password updated. Other devices have been signed out."
          : "Password updated. Other devices stay signed in.",
      );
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
      id="security"
      aria-labelledby="security-heading"
      className={cn(settingsCardClass, "scroll-mt-24")}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[0.8125rem] font-medium text-muted-foreground">
            Security
          </p>
          <h2
            id="security-heading"
            className="mt-1 font-display text-xl font-semibold tracking-[-0.02em] text-foreground sm:text-[1.375rem]"
          >
            Change password
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
            Confirm your current password before setting a new one. You will
            stay signed in on this device after the change.
          </p>
        </div>
        <span
          className="hidden size-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-primary sm:inline-flex"
          aria-hidden="true"
        >
          <Lock className="size-5" />
        </span>
      </div>

      <form ref={formRef} onSubmit={handleSubmit} noValidate className="mt-5 space-y-5">
        {formError ? <FormBanner variant="error">{formError}</FormBanner> : null}
        {success ? <FormBanner variant="success">{success}</FormBanner> : null}

        <PasswordField
          id="currentPassword"
          label="Current password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(event) => {
            setCurrentPassword(event.target.value);
            clearFieldError("currentPassword");
          }}
          error={errors.currentPassword}
          disabled={pending}
        />

        <PasswordField
          id="newPassword"
          label="New password"
          autoComplete="new-password"
          value={newPassword}
          onChange={(event) => {
            setNewPassword(event.target.value);
            clearFieldError("newPassword");
          }}
          error={errors.newPassword}
          disabled={pending}
        />

        <PasswordField
          id="confirmPassword"
          label="Confirm new password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(event) => {
            setConfirmPassword(event.target.value);
            clearFieldError("confirmPassword");
          }}
          error={errors.confirmPassword}
          disabled={pending}
        />

        <PasswordRules
          password={newPassword}
          confirmPassword={confirmPassword}
        />

        <label
          htmlFor="revokeOtherSessions"
          className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border bg-secondary/35 px-4 py-3"
        >
          <input
            id="revokeOtherSessions"
            name="revokeOtherSessions"
            type="checkbox"
            checked={revokeOtherSessions}
            onChange={(event) => {
              setRevokeOtherSessions(event.target.checked);
              setFormError(null);
              setSuccess(null);
            }}
            disabled={pending}
            aria-labelledby="revokeOtherSessions-label"
            aria-describedby="revokeOtherSessions-hint"
            className="mt-0.5 size-4 shrink-0 cursor-pointer rounded border-input accent-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          />
          <span className="min-w-0">
            <span
              id="revokeOtherSessions-label"
              className="block text-sm font-medium text-foreground"
            >
              Sign out other devices
            </span>
            <span
              id="revokeOtherSessions-hint"
              className="mt-1 block text-[0.8125rem] leading-relaxed text-muted-foreground"
            >
              Recommended. Ends active sessions on other browsers and phones.
            </span>
          </span>
        </label>

        <SubmitButton
          pending={pending}
          pendingLabel="Updating password…"
          className="sm:w-auto sm:min-w-44 sm:px-6"
        >
          Update password
        </SubmitButton>
      </form>

      <p className="mt-5 text-[0.8125rem] leading-relaxed text-muted-foreground">
        PaySplit will never ask for your password or one-time codes by email or
        phone.
      </p>
    </section>
  );
}
