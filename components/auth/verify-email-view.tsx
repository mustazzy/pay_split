"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, ShieldAlert } from "lucide-react";
import {
  AuthFooter,
  AuthHeading,
  FormBanner,
  SubmitButton,
  TextField,
} from "@/components/auth/form-controls";
import { ButtonLink } from "@/components/ui/button-link";
import { fieldErrors, forgotPasswordSchema } from "@/lib/auth/validation";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";

function verificationErrorMessage(code?: string): string {
  switch (code) {
    case "TOKEN_EXPIRED":
      return "That verification link has expired. Request a fresh link below.";
    case "INVALID_TOKEN":
      return "That verification link isn't valid. It may already have been used, so request a new one below.";
    case "USER_NOT_FOUND":
      return "We couldn't match that link to an account. Try signing in or create an account.";
    default:
      return "We couldn't verify that link. Request a fresh one below.";
  }
}

export function VerifyEmailView({
  verified = false,
  error,
  initialEmail = "",
}: {
  verified?: boolean;
  error?: string;
  initialEmail?: string;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [emailError, setEmailError] = useState<string | undefined>();
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(
      () => setCooldown((current) => Math.max(0, current - 1)),
      1000,
    );
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function handleResend(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setEmailError(fieldErrors(parsed.error).email);
      focusFirstInvalid();
      return;
    }
    setEmailError(undefined);
    setFeedback(null);
    setPending(true);
    try {
      const res = await fetch("/api/auth/send-verification-email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: parsed.data.email,
          callbackURL: "/verify-email?verified=1",
        }),
      });
      if (res.ok) {
        setFeedback({
          tone: "success",
          text: "If that address still needs verification, a new link is on its way. Check your inbox.",
        });
      } else if (res.status === 429) {
        const seconds =
          Number(
            res.headers.get("x-retry-after") ??
              res.headers.get("retry-after") ??
              "60",
          ) || 60;
        setCooldown(seconds);
        setFeedback({
          tone: "error",
          text: `Too many requests. Try again in ${seconds} seconds.`,
        });
      } else {
        setFeedback({
          tone: "error",
          text: "We couldn't send a new link right now. Please try again in a moment.",
        });
      }
    } catch {
      setFeedback({
        tone: "error",
        text: "We couldn't reach PaySplit. Check your connection and try again.",
      });
    } finally {
      setPending(false);
    }
  }

  if (verified && !error) {
    return (
      <div>
        <div className="mb-5 inline-flex size-12 items-center justify-center rounded-2xl bg-success-muted text-success">
          <CheckCircle2 className="size-6" aria-hidden="true" />
        </div>
        <AuthHeading
          title="Email verified"
          description="Your email address is confirmed. Sign in to continue setting up your PaySplit account."
        />
        <div className="space-y-3">
          <ButtonLink
            href="/sign-in?next=/onboarding/profile"
            className="h-12 w-full rounded-xl text-[0.95rem] font-semibold"
          >
            Continue to profile setup
          </ButtonLink>
          <ButtonLink
            href="/sign-in"
            variant="outline"
            className="h-12 w-full rounded-xl text-[0.95rem]"
          >
            Sign in to your dashboard
          </ButtonLink>
        </div>
        <p className="mt-6 text-center text-[0.8125rem] leading-relaxed text-muted-foreground">
          Signing in first takes you to profile setup. You can also go straight
          to your dashboard and pick up onboarding there.
        </p>
      </div>
    );
  }

  const errorText = error ? verificationErrorMessage(error) : null;

  return (
    <div>
      <div className="mb-5 inline-flex size-12 items-center justify-center rounded-2xl bg-accent text-primary">
        {error ? (
          <ShieldAlert className="size-6 text-destructive" aria-hidden="true" />
        ) : (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-6"
            aria-hidden="true"
          >
            <rect x="3" y="5" width="18" height="14" rx="3" />
            <path d="m4 7 8 6 8-6" />
          </svg>
        )}
      </div>
      <AuthHeading
        title="Verify your email"
        description={
          error
            ? "We couldn't confirm your email from that link. Request a new link and try again."
            : "We sent a verification link to your inbox. Open it to activate your account. It expires in 1 hour."
        }
      />

      {errorText ? (
        <div className="mb-5">
          <FormBanner variant="error">{errorText}</FormBanner>
        </div>
      ) : null}

      <form ref={formRef} onSubmit={handleResend} noValidate className="space-y-5">
        <TextField
          id="resendEmail"
          name="email"
          type="email"
          label="Email address"
          autoComplete="email"
          inputMode="email"
          placeholder="you@example.com"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            setEmailError(undefined);
            setFeedback(null);
          }}
          error={emailError}
          hint="Use the email you registered with."
          aria-invalid={emailError ? true : undefined}
        />

        {feedback ? (
          <FormBanner variant={feedback.tone}>{feedback.text}</FormBanner>
        ) : null}

        <SubmitButton
          pending={pending}
          pendingLabel="Sending new link…"
          disabled={cooldown > 0}
        >
          {cooldown > 0
            ? `Try again in ${cooldown}s`
            : "Resend verification email"}
        </SubmitButton>
      </form>

      <AuthFooter
        prompt="Already verified?"
        linkLabel="Sign in"
        href="/sign-in"
      />
    </div>
  );
}
