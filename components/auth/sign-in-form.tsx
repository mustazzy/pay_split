"use client";

import { useState } from "react";
import Link from "next/link";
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
  sanitizeNextPath,
  signInSchema,
  type SignInInput,
} from "@/lib/auth/validation";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";

type FieldName = keyof SignInInput;

export function SignInForm({
  redirectTo = "/dashboard",
}: {
  redirectTo?: string;
}) {
  const router = useRouter();
  const destination = sanitizeNextPath(redirectTo);
  const [values, setValues] = useState<SignInInput>({ email: "", password: "" });
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  function update(name: FieldName, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: undefined }));
    setFormError(null);
    setUnverifiedEmail(null);
    setResendMessage(null);
  }

  function blur(name: FieldName) {
    const parsed = signInSchema.safeParse(values);
    if (parsed.success) return;
    const issue = parsed.error.issues.find(
      (item) => String(item.path[0] ?? "") === name,
    );
    setErrors((current) => ({ ...current, [name]: issue?.message }));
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
      const res = await fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: parsed.data.email,
          password: parsed.data.password,
        }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        router.push(destination);
        router.refresh();
        return;
      }
      const apiError = readApiError(body);
      if (apiError.code === "EMAIL_NOT_VERIFIED") {
        setUnverifiedEmail(parsed.data.email);
        setFormError(null);
      } else if (res.status === 429) {
        setFormError(
          "Too many sign-in attempts. Wait a moment, then try again.",
        );
      } else if (res.status === 401 || res.status === 400) {
        setFormError(
          apiError.message && apiError.code !== "INVALID_EMAIL_OR_PASSWORD"
            ? apiError.message
            : "That email and password don't match. Check them and try again.",
        );
      } else {
        setFormError(
          apiError.message ?? "We couldn't sign you in. Please try again.",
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

  async function resendVerification() {
    if (!unverifiedEmail) return;
    setResending(true);
    setResendMessage(null);
    try {
      const res = await fetch("/api/auth/send-verification-email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: unverifiedEmail,
          callbackURL: "/verify-email?verified=1",
        }),
      });
      if (res.ok) {
        setResendMessage({
          tone: "success",
          text: "A fresh verification link is on its way. Check your inbox.",
        });
      } else if (res.status === 429) {
        const seconds =
          Number(
            res.headers.get("x-retry-after") ??
              res.headers.get("retry-after") ??
              "60",
          ) || 60;
        setResendMessage({
          tone: "error",
          text: `Too many requests. Try again in ${seconds} seconds.`,
        });
      } else {
        setResendMessage({
          tone: "error",
          text: "We couldn't send the email right now. Please try again.",
        });
      }
    } catch {
      setResendMessage({
        tone: "error",
        text: "We couldn't reach PaySplit. Check your connection and try again.",
      });
    } finally {
      setResending(false);
    }
  }

  return (
    <div>
      <AuthHeading
        title="Welcome back"
        description="Sign in to check your salary account, rules and recent splits."
      />

      <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-5">
        {formError ? <FormBanner variant="error">{formError}</FormBanner> : null}

        {unverifiedEmail ? (
          <FormBanner
            variant="info"
            action={
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <button
                  type="button"
                  onClick={resendVerification}
                  disabled={resending}
                  className="font-medium text-primary underline-offset-4 hover:underline disabled:opacity-60"
                >
                  {resending ? "Sending…" : "Resend verification email"}
                </button>
                <Link
                  href={`/verify-email?email=${encodeURIComponent(unverifiedEmail)}`}
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  Open verification page
                </Link>
              </div>
            }
          >
            <p>
              Your email isn&apos;t verified yet. Open the link we sent to{" "}
              <span className="font-medium break-all">{unverifiedEmail}</span>{" "}
              before signing in.
            </p>
            {resendMessage ? (
              <p
                role={resendMessage.tone === "error" ? "alert" : "status"}
                className={
                  resendMessage.tone === "error"
                    ? "mt-1.5 text-destructive"
                    : "mt-1.5 text-success"
                }
              >
                {resendMessage.text}
              </p>
            ) : null}
          </FormBanner>
        ) : null}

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
          autoComplete="current-password"
          placeholder="Enter your password"
          value={values.password}
          onChange={(event) => update("password", event.target.value)}
          onBlur={() => blur("password")}
          error={errors.password}
          aria-invalid={errors.password ? true : undefined}
          action={
            <Link
              href="/forgot-password"
              className="text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline"
            >
              Forgot password?
            </Link>
          }
        />

        <SubmitButton pending={pending} pendingLabel="Signing in…">
          Sign in
        </SubmitButton>
      </form>

      <AuthFooter
        prompt="New to PaySplit?"
        linkLabel="Create an account"
        href="/register"
      />
    </div>
  );
}
