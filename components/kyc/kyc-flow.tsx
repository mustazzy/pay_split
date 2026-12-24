"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  Loader2,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  Upload,
} from "lucide-react";
import {
  FormBanner,
  FormField,
  SubmitButton,
  inputClass,
} from "@/components/auth/form-controls";
import { KycProgress } from "@/components/kyc/kyc-progress";
import { KycStatusBanner } from "@/components/kyc/kyc-status-banner";
import { RestrictedActionNotice } from "@/components/kyc/restricted-action-notice";
import { Button } from "@/components/ui/button";
import { ButtonAnchor, ButtonLink } from "@/components/ui/button-link";
import { Input } from "@/components/ui/input";
import { readApiError } from "@/lib/auth/validation";
import type { KycIdentifierDefinition } from "@/lib/kyc/config";
import type {
  KycCodeStep,
  KycOverview,
  KycVerificationView,
} from "@/lib/kyc/view-types";
import type { KycIdType, KycStatus } from "@/lib/onboarding/steps";
import { onboardingCardClass } from "@/lib/ui/surfaces";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";
import { cn } from "@/lib/utils";

export interface KycProfileContext {
  complete: boolean;
  countryCode: string | null;
  countryName: string | null;
  maskedPhone: string | null;
  emailVerified: boolean;
}

interface ApiFailure {
  ok: false;
  status: number;
  code?: string;
  message: string;
  fields?: Record<string, string>;
}

type ApiResult<T> = { ok: true; data: T } | ApiFailure;

async function requestJson<T>(
  url: string,
  init?: RequestInit,
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    return {
      ok: false,
      status: 0,
      message: "We couldn't reach PaySplit. Check your connection and try again.",
    };
  }

  const body = (await response.json().catch(() => null)) as {
    data?: T;
  } | null;

  if (!response.ok) {
    const apiError = readApiError(body);
    return {
      ok: false,
      status: response.status,
      code: apiError.code,
      message:
        apiError.message ??
        "Something went wrong on our side. Please try again.",
      fields: apiError.fields,
    };
  }

  if (!body || typeof body !== "object" || body.data === undefined) {
    return {
      ok: false,
      status: response.status,
      message: "We got an unexpected response. Please try again.",
    };
  }

  return { ok: true, data: body.data };
}

function failureMessage(failure: ApiFailure): string {
  if (failure.status === 401) {
    return "Your session has expired. Sign in again to continue.";
  }
  return failure.message;
}

function mergeVerification(
  overview: KycOverview,
  verification: KycVerificationView,
): KycOverview {
  return {
    ...overview,
    status: verification.status,
    statusLabel: verification.statusLabel,
    livenessStatus: verification.livenessStatus,
    livenessLabel: verification.livenessLabel,
    idType: verification.idType,
    maskedIdentifier: verification.maskedIdentifier,
    actionMessage: verification.actionMessage,
    nextStep: verification.nextStep,
    canStart:
      overview.canStart &&
      verification.status !== "approved" &&
      verification.status !== "pending_review",
    verification,
  };
}

type BusyAction = "start" | "code" | "resend" | "liveness" | "refresh" | null;

type NigerianIdType = Extract<KycIdType, "bvn" | "nin">;

interface InternationalFields {
  documentType: string;
  documentNumber: string;
  dateOfBirth: string;
  address: string;
}

const EMPTY_INTERNATIONAL: InternationalFields = {
  documentType: "",
  documentNumber: "",
  dateOfBirth: "",
  address: "",
};

const MAX_SELFIE_BYTES = 4 * 1024 * 1024;
const SELFIE_TYPES = ["image/jpeg", "image/png", "image/webp"];

const cardClass = onboardingCardClass;

function VerificationDetails({
  verification,
  className,
}: {
  verification: KycVerificationView;
  className?: string;
}) {
  return (
    <dl
      className={cn(
        "grid gap-x-4 rounded-2xl border border-border/80 bg-secondary/35 px-4 py-1 sm:grid-cols-2",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-4 py-2.5">
        <dt className="text-[0.8125rem] text-muted-foreground">Document</dt>
        <dd className="text-[0.8125rem] font-medium tabular-nums text-foreground">
          {verification.maskedIdentifier}
        </dd>
      </div>
      <div className="flex items-center justify-between gap-4 py-2.5">
        <dt className="text-[0.8125rem] text-muted-foreground">Status</dt>
        <dd className="text-[0.8125rem] font-medium text-foreground">
          {verification.statusLabel}
        </dd>
      </div>
      <div className="flex items-center justify-between gap-4 border-t border-border/60 py-2.5">
        <dt className="text-[0.8125rem] text-muted-foreground">Liveness</dt>
        <dd className="text-[0.8125rem] font-medium text-foreground">
          {verification.livenessLabel}
        </dd>
      </div>
      <div className="flex items-center justify-between gap-4 border-t border-border/60 py-2.5">
        <dt className="text-[0.8125rem] text-muted-foreground">Attempt</dt>
        <dd className="text-[0.8125rem] font-medium tabular-nums text-foreground">
          {verification.attemptNo}
        </dd>
      </div>
    </dl>
  );
}

function PrerequisiteCard({
  emailVerified,
  profileComplete,
}: {
  emailVerified: boolean;
  profileComplete: boolean;
}) {
  const emailFirst = !emailVerified;
  return (
    <section className={cardClass}>
      <div className="mb-5 inline-flex size-12 items-center justify-center rounded-2xl bg-secondary text-primary">
        <LockKeyhole className="size-6" aria-hidden="true" />
      </div>
      <p className="text-[0.8125rem] font-medium text-muted-foreground">
        Step 3 of 3 · Identity verification
      </p>
      <h1 className="mt-2 font-display text-[2.1rem] leading-[1.08] font-semibold tracking-[-0.03em] text-foreground sm:text-[2.35rem]">
        {emailFirst ? "Verify your email first" : "Set up your profile first"}
      </h1>
      <p className="mt-2.5 text-[0.975rem] leading-relaxed text-muted-foreground">
        {emailFirst
          ? "Confirm your email address so we can secure your account before you verify your identity."
          : "Add your country and phone number so we can apply the right identity checks for your market."}
      </p>

      <div className="mt-5">
        <FormBanner variant="info">
          {emailFirst
            ? "Identity verification unlocks once your email is verified."
            : "Identity verification unlocks once your country and phone number are saved."}
        </FormBanner>
      </div>

      <div className="mt-6 space-y-3">
        <ButtonLink
          href={emailFirst ? "/verify-email" : "/onboarding/profile"}
          className="h-12 w-full rounded-xl px-5 text-[0.95rem] font-semibold"
        >
          {emailFirst ? "Verify email" : "Set up profile"}
          <ArrowRight data-icon="inline-end" aria-hidden="true" />
        </ButtonLink>
        <ButtonAnchor
          href="/dashboard"
          variant="outline"
          className="h-12 w-full rounded-xl text-[0.95rem]"
        >
          Back to dashboard
        </ButtonAnchor>
      </div>
      {!profileComplete && emailFirst ? (
        <p className="mt-5 text-center text-[0.8125rem] leading-relaxed text-muted-foreground">
          You&apos;ll set up your country and phone number right after.
        </p>
      ) : null}
    </section>
  );
}

function isNigerianIdType(value: unknown): value is NigerianIdType {
  return value === "bvn" || value === "nin";
}

export function KycFlow({
  initialKyc,
  profile,
  sandboxIdentifiers = null,
}: {
  initialKyc: KycOverview;
  profile: KycProfileContext;
  sandboxIdentifiers?: Partial<Record<"bvn" | "nin", string>> | null;
}) {
  const router = useRouter();
  const [kyc, setKyc] = useState<KycOverview>(initialKyc);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [challenge, setChallenge] = useState<KycCodeStep | null>(() => {
    const verification = initialKyc.verification;
    if (verification?.stage !== "awaiting_code") return null;
    return {
      codeSent: true,
      maskedDestination: profile.maskedPhone,
      expiresAt: null,
    };
  });

  const [selectedIdType, setSelectedIdType] = useState<NigerianIdType>(() =>
    isNigerianIdType(initialKyc.verification?.idType)
      ? initialKyc.verification.idType
      : "bvn",
  );
  const [identifier, setIdentifier] = useState("");
  const [code, setCode] = useState("");
  const [selfie, setSelfie] = useState<{ dataUrl: string; name: string } | null>(
    null,
  );
  const [intl, setIntl] = useState<InternationalFields>(EMPTY_INTERNATIONAL);
  const selfieInputRef = useRef<HTMLInputElement>(null);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  const verification = kyc.verification;
  const flow = kyc.flow;
  const status: KycStatus = kyc.status;

  const clearFeedback = () => {
    setError(null);
    setFieldErrors({});
  };

  function handleIdTypeChange(next: NigerianIdType) {
    setSelectedIdType(next);
    setIdentifier("");
    clearFeedback();
  }

  function handleIdentifierChange(value: string) {
    setIdentifier(value.replace(/\D/g, "").slice(0, 11));
    setError(null);
    setFieldErrors((current) => {
      if (!current.identifier && !current.idType) return current;
      const next = { ...current };
      delete next.identifier;
      delete next.idType;
      return next;
    });
  }

  function handleIntlChange(field: keyof InternationalFields, value: string) {
    setIntl((current) => ({ ...current, [field]: value }));
    setError(null);
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function handleCodeChange(value: string) {
    setCode(value.replace(/\D/g, "").slice(0, 10));
    setError(null);
    setFieldErrors((current) => {
      if (!current.code) return current;
      const next = { ...current };
      delete next.code;
      return next;
    });
  }

  function handleSelfieChange(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;

    setError(null);
    setFieldErrors((current) => {
      if (!current.image) return current;
      const next = { ...current };
      delete next.image;
      return next;
    });

    if (!SELFIE_TYPES.includes(file.type)) {
      setFieldErrors({ image: "Upload a JPG, PNG or WebP photo." });
      focusFirstInvalid();
      return;
    }
    if (file.size > MAX_SELFIE_BYTES) {
      setFieldErrors({ image: "Choose a photo smaller than 4 MB." });
      focusFirstInvalid();
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setSelfie({ dataUrl: reader.result, name: file.name });
      } else {
        setFieldErrors({ image: "We couldn't read that photo. Try another one." });
        focusFirstInvalid();
      }
    };
    reader.onerror = () => {
      setFieldErrors({ image: "We couldn't read that photo. Try another one." });
      focusFirstInvalid();
    };
    reader.readAsDataURL(file);
  }

  async function handleStartSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!flow) return;
    clearFeedback();
    setNotice(null);

    let payload: Record<string, unknown>;
    if (flow.path === "nigeria") {
      const definition =
        flow.identifiers.find((item) => item.idType === selectedIdType) ??
        flow.identifiers[0];
      const normalized = identifier.replace(/\D/g, "");
      if (!/^\d{11}$/.test(normalized)) {
        setFieldErrors({
          identifier: `Enter a valid 11-digit ${definition.label}.`,
        });
        setError("Please check the highlighted field.");
        focusFirstInvalid();
        return;
      }
      payload = { idType: selectedIdType, identifier: normalized };
    } else {
      const errors: Record<string, string> = {};
      const options =
        flow.fields.find((field) => field.name === "documentType")?.options ??
        [];
      if (
        !intl.documentType ||
        !options.some((option) => option.value === intl.documentType)
      ) {
        errors.documentType = "Choose the identity document you will use.";
      }
      const documentNumber = intl.documentNumber.trim().toUpperCase();
      if (!documentNumber) {
        errors.documentNumber = "Document number is required.";
      } else if (!/^[A-Z0-9-]{4,40}$/.test(documentNumber)) {
        errors.documentNumber =
          "Enter a valid document number using letters, numbers and hyphens.";
      }
      const dateOfBirth = intl.dateOfBirth.trim();
      if (!dateOfBirth) {
        errors.dateOfBirth = "Date of birth is required.";
      } else {
        const parsed = new Date(`${dateOfBirth}T00:00:00Z`);
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) ||
          Number.isNaN(parsed.getTime()) ||
          parsed.toISOString().slice(0, 10) !== dateOfBirth ||
          parsed.getTime() > Date.now()
        ) {
          errors.dateOfBirth =
            "Enter a valid date of birth that is not in the future.";
        }
      }
      const address = intl.address.trim();
      if (address.length > 200) {
        errors.address = "Keep the address under 200 characters.";
      }
      if (Object.keys(errors).length > 0) {
        setFieldErrors(errors);
        setError("Please check the highlighted fields.");
        focusFirstInvalid();
        return;
      }
      payload = {
        idType: "international",
        documentType: intl.documentType,
        documentNumber,
        dateOfBirth,
        ...(address ? { address } : {}),
      };
    }

    setBusy("start");
    const result = await requestJson<{
      verification: KycVerificationView;
      challenge: KycCodeStep | null;
      resumed: boolean;
      created: boolean;
    }>("/api/v1/kyc/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    setBusy(null);

    if (!result.ok) {
      if (result.fields) {
        setFieldErrors(result.fields);
        focusFirstInvalid();
      }
      setError(failureMessage(result));
      return;
    }

    const nextVerification = result.data.verification;
    const nextChallenge = result.data.challenge;
    setKyc((current) => mergeVerification(current, nextVerification));
    setChallenge(nextChallenge);
    setIdentifier("");
    setCode("");
    setSelfie(null);
    setIntl(EMPTY_INTERNATIONAL);
    clearFeedback();
    setNotice(null);
    router.refresh();
  }

  async function handleCodeSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!verification) return;
    clearFeedback();
    const normalized = code.replace(/\D/g, "");
    if (!/^\d{4,10}$/.test(normalized)) {
      setFieldErrors({ code: "Enter the 4-10 digit code we sent you." });
      focusFirstInvalid();
      return;
    }

    setBusy("code");
    const result = await requestJson<{ verification: KycVerificationView }>(
      `/api/v1/kyc/${verification.id}/code`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: normalized }),
      },
    );
    setBusy(null);

    if (!result.ok) {
      if (result.fields) {
        setFieldErrors(result.fields);
        focusFirstInvalid();
      }
      setError(failureMessage(result));
      return;
    }

    const nextVerification = result.data.verification;
    setKyc((current) => mergeVerification(current, nextVerification));
    setCode("");
    setChallenge(null);
    clearFeedback();
    setNotice(
      nextVerification.requiresLiveness
        ? "Code verified. Next, complete your liveness check."
        : "Code verified. Your verification is now pending review.",
    );
    router.refresh();
  }

  async function handleResend() {
    if (!verification) return;
    setError(null);
    setFieldErrors({});
    setBusy("resend");
    const result = await requestJson<{
      verification: KycVerificationView;
      challenge: KycCodeStep;
    }>(`/api/v1/kyc/${verification.id}/resend-code`, { method: "POST" });
    setBusy(null);

    if (!result.ok) {
      setError(failureMessage(result));
      return;
    }

    setKyc((current) =>
      mergeVerification(current, result.data.verification),
    );
    setChallenge(result.data.challenge);
    setCode("");
    setNotice(
      `New code sent to ${
        result.data.challenge.maskedDestination ?? "your phone"
      }.`,
    );
    router.refresh();
  }

  async function handleLivenessSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!verification) return;
    clearFeedback();
    if (!selfie) {
      setFieldErrors({ image: "Capture a clear selfie before continuing." });
      focusFirstInvalid();
      return;
    }

    setBusy("liveness");
    const result = await requestJson<{ verification: KycVerificationView }>(
      `/api/v1/kyc/${verification.id}/liveness`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ image: selfie.dataUrl }),
      },
    );
    setBusy(null);

    if (!result.ok) {
      if (result.fields) {
        setFieldErrors(result.fields);
        focusFirstInvalid();
      }
      setError(failureMessage(result));
      return;
    }

    const nextVerification = result.data.verification;
    setKyc((current) => mergeVerification(current, nextVerification));
    setSelfie(null);
    clearFeedback();
    if (nextVerification.status === "approved") {
      setNotice("Liveness confirmed. Your identity is verified.");
    } else if (nextVerification.status === "pending_review") {
      setNotice("Liveness submitted. Your verification is now pending review.");
    } else {
      setNotice(null);
    }
    router.refresh();
  }

  async function handleRefresh() {
    if (!verification) return;
    setError(null);
    setNotice(null);
    setBusy("refresh");
    const result = await requestJson<{ verification: KycVerificationView }>(
      `/api/v1/kyc/${verification.id}?refresh=1`,
    );
    setBusy(null);

    if (!result.ok) {
      setError(failureMessage(result));
      return;
    }

    const nextVerification = result.data.verification;
    setKyc((current) => mergeVerification(current, nextVerification));
    if (nextVerification.status === "pending_review") {
      setNotice("Still pending review. We'll update you when there's a change.");
    } else if (nextVerification.status === "approved") {
      setNotice("Your identity is approved.");
    }
    router.refresh();
  }

  if (!profile.emailVerified || !profile.complete || !flow) {
    return (
      <PrerequisiteCard
        emailVerified={profile.emailVerified}
        profileComplete={profile.complete}
      />
    );
  }

  const stage = verification?.stage;
  let heading = "Verify your identity";
  let description = flow.instructions;

  if (status === "approved") {
    heading = "Your identity is verified";
    description = "Your identity is approved. Financial features are unlocked.";
  } else if (status === "pending_review") {
    heading = "Identity check in review";
    description =
      "We're reviewing your details. You can leave this page and come back anytime.";
  } else if (status === "rejected") {
    heading = "Verify your identity again";
    description =
      "Your previous verification wasn't approved. Choose your ID type and try again.";
  } else if (status === "reverification_required") {
    heading = "Verify your identity again";
    description =
      "Your previous verification can no longer be used. Complete a new verification to restore access.";
  } else if (status === "in_progress" || status === "action_required") {
    if (
      stage === "awaiting_code" &&
      verification?.requiresCode &&
      !verification.codeVerified
    ) {
      heading = "Enter your verification code";
      description = `We sent a verification code to ${
        challenge?.maskedDestination ?? profile.maskedPhone ?? "your phone"
      }.`;
    } else if (stage === "awaiting_liveness" && verification?.requiresLiveness) {
      heading =
        status === "action_required"
          ? "Retake your liveness check"
          : "Complete your liveness check";
      description =
        status === "action_required"
          ? "Your last check didn't pass. Find even lighting and keep your face centered."
          : "Take a quick selfie so we can confirm you're the person on the ID.";
    } else if (stage === "pending_review") {
      heading = "Identity check in review";
      description =
        "We're reviewing your details. You can leave this page and come back anytime.";
    } else {
      heading = "Continue your identity verification";
      description = kyc.nextStep ?? flow.instructions;
    }
  }

  const nigerianDefinition: KycIdentifierDefinition | undefined =
    flow.identifiers.find((item) => item.idType === selectedIdType) ??
    flow.identifiers[0];
  const documentTypeField = flow.fields.find(
    (field) => field.name === "documentType",
  );
  const documentNumberField = flow.fields.find(
    (field) => field.name === "documentNumber",
  );
  const dateOfBirthField = flow.fields.find(
    (field) => field.name === "dateOfBirth",
  );
  const addressField = flow.fields.find((field) => field.name === "address");

  function renderApproved() {
    return (
      <div className="space-y-4">
        {notice ? <FormBanner variant="success">{notice}</FormBanner> : null}
        <div className="flex items-start gap-2.5 rounded-2xl border border-success/25 bg-success-muted/50 px-4 py-3.5 text-sm leading-relaxed text-foreground/80">
          <ShieldCheck
            className="mt-0.5 size-4 shrink-0 text-success"
            aria-hidden="true"
          />
          <p>
            Your salary account, split rules and transfers are now available.
            You can safely close this page.
          </p>
        </div>
        <ButtonAnchor
          href="/dashboard"
          className="h-12 w-full rounded-xl px-5 text-[0.95rem] font-semibold"
        >
          Go to dashboard
          <ArrowRight data-icon="inline-end" aria-hidden="true" />
        </ButtonAnchor>
      </div>
    );
  }

  function renderPending() {
    return (
      <div className="space-y-4">
        <div className="rounded-2xl border border-border/80 bg-secondary/35 px-4 py-3.5 text-sm leading-relaxed text-muted-foreground">
          <p>
            You can leave this page. Your status will update when the review is
            complete. Check back anytime to see the latest status.
          </p>
        </div>
        {notice ? <FormBanner variant="success">{notice}</FormBanner> : null}
        <div className="flex flex-col gap-3 sm:flex-row">
          {verification ? (
            <Button
              type="button"
              variant="outline"
              onClick={handleRefresh}
              disabled={busy === "refresh"}
              className="h-12 flex-1 rounded-xl text-[0.95rem]"
            >
              {busy === "refresh" ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  Checking status…
                </>
              ) : (
                <>
                  <RefreshCw className="size-4" aria-hidden="true" />
                  Check status
                </>
              )}
            </Button>
          ) : null}
          <ButtonAnchor
            href="/dashboard"
            className="h-12 flex-1 rounded-xl px-5 text-[0.95rem] font-semibold"
          >
            Back to dashboard
          </ButtonAnchor>
        </div>
      </div>
    );
  }

  function renderCodeForm() {
    return (
      <form ref={formRef} onSubmit={handleCodeSubmit} noValidate className="space-y-5">
        {notice ? <FormBanner variant="success">{notice}</FormBanner> : null}
        <FormField
          id="code"
          label="Verification code"
          error={fieldErrors.code}
          hint={`Enter the code sent to ${
            challenge?.maskedDestination ?? profile.maskedPhone ?? "your phone"
          }.`}
        >
          <Input
            id="code"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={10}
            placeholder="4-10 digit code"
            value={code}
            onChange={(event) => handleCodeChange(event.target.value)}
            aria-invalid={fieldErrors.code ? true : undefined}
            aria-describedby={fieldErrors.code ? "code-error" : "code-hint"}
            className={cn(
              inputClass,
              "text-center text-lg font-semibold tracking-[0.35em] placeholder:text-sm placeholder:font-normal placeholder:tracking-normal",
            )}
          />
        </FormField>
        <SubmitButton pending={busy === "code"} pendingLabel="Checking code…">
          Verify code
        </SubmitButton>
        <div className="flex items-center justify-between gap-3">
          <p className="text-[0.8125rem] text-muted-foreground">
            Didn&apos;t get it?
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={handleResend}
            disabled={busy === "resend"}
            className="h-10 rounded-xl px-4 text-[0.875rem]"
          >
            {busy === "resend" ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                Sending…
              </>
            ) : (
              "Resend code"
            )}
          </Button>
        </div>
        <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
          For your security, codes expire quickly and can only be used once.
        </p>
      </form>
    );
  }

  function renderLivenessForm() {
    return (
      <form ref={formRef} onSubmit={handleLivenessSubmit} noValidate className="space-y-5">
        {notice ? <FormBanner variant="success">{notice}</FormBanner> : null}
        <div className="rounded-2xl border border-dashed border-border bg-secondary/30 p-4">
          {selfie ? (
            <div className="flex flex-col items-center gap-3">
              <Image
                src={selfie.dataUrl}
                alt="Selfie preview"
                width={160}
                height={160}
                unoptimized
                className="size-36 rounded-full border-4 border-card object-cover shadow-sm"
              />
              <p className="max-w-full truncate text-[0.8125rem] text-muted-foreground">
                {selfie.name}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => selfieInputRef.current?.click()}
                  aria-invalid={fieldErrors.image ? true : undefined}
                  aria-describedby={
                    fieldErrors.image ? "selfie-error" : undefined
                  }
                  className="h-9 rounded-xl px-3.5"
                >
                  <Camera className="size-4" aria-hidden="true" />
                  Retake photo
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelfie(null)}
                  className="h-9 rounded-xl px-3.5"
                >
                  Remove
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 py-4 text-center">
              <span className="inline-flex size-12 items-center justify-center rounded-2xl bg-card text-primary shadow-sm">
                <Camera className="size-5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-medium text-foreground">
                  Take or upload a clear selfie
                </p>
                <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
                  Face the camera in good lighting and keep your whole face in
                  frame.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => selfieInputRef.current?.click()}
                aria-invalid={fieldErrors.image ? true : undefined}
                aria-describedby={
                  fieldErrors.image ? "selfie-error" : undefined
                }
                className="h-10 rounded-xl px-4 text-[0.875rem] font-semibold"
              >
                <Upload className="size-4" aria-hidden="true" />
                Choose selfie
              </Button>
            </div>
          )}
          <input
            ref={selfieInputRef}
            id="selfie-input"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="user"
            aria-label="Selfie photo"
            aria-invalid={fieldErrors.image ? true : undefined}
            aria-describedby={fieldErrors.image ? "selfie-error" : undefined}
            onChange={handleSelfieChange}
            className="sr-only"
          />
        </div>
        {fieldErrors.image ? (
          <p id="selfie-error" className="text-[0.8125rem] text-destructive">
            {fieldErrors.image}
          </p>
        ) : null}
        <SubmitButton
          pending={busy === "liveness"}
          pendingLabel="Checking liveness…"
          disabled={!selfie}
        >
          Complete liveness check
        </SubmitButton>
        <p className="flex items-start gap-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
          <LockKeyhole
            className="mt-0.5 size-3.5 shrink-0"
            aria-hidden="true"
          />
          Your selfie is used only to confirm your identity and is never shown
          to other users.
        </p>
      </form>
    );
  }

  function renderStartForm() {
    return (
      <form ref={formRef} onSubmit={handleStartSubmit} noValidate className="space-y-5">
        {notice ? <FormBanner variant="success">{notice}</FormBanner> : null}
        {flow?.path === "nigeria" ? (
          <>
            <fieldset
              className="space-y-2"
              aria-describedby={fieldErrors.idType ? "idType-error" : undefined}
            >
              <legend className="text-[0.8125rem] font-medium text-foreground">
                Choose ID type
              </legend>
              <div className="grid grid-cols-2 gap-2.5">
                {flow.identifiers.map((definition) => {
                  const selected = selectedIdType === definition.idType;
                  return (
                    <label
                      key={definition.idType}
                      className={cn(
                        "relative flex cursor-pointer flex-col gap-1 rounded-2xl border p-3.5 transition-colors focus-within:ring-2 focus-within:ring-ring/40",
                        selected
                          ? "border-primary bg-secondary shadow-[inset_0_0_0_1px_rgba(15,50,74,0.12)]"
                          : "border-border bg-card hover:bg-secondary/40",
                      )}
                    >
                      <input
                        type="radio"
                        name="idType"
                        value={definition.idType}
                        checked={selected}
                        onChange={() => handleIdTypeChange(definition.idType)}
                        aria-describedby={
                          fieldErrors.idType ? "idType-error" : undefined
                        }
                        className="sr-only"
                      />
                      <span className="flex items-center justify-between gap-2">
                        <span className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground">
                          {definition.label}
                        </span>
                        <span
                          className={cn(
                            "inline-flex size-5 items-center justify-center rounded-full border",
                            selected
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-input bg-card",
                          )}
                          aria-hidden="true"
                        >
                          {selected ? <Check className="size-3" /> : null}
                        </span>
                      </span>
                      <span className="text-[0.75rem] leading-relaxed text-muted-foreground">
                        {definition.label === "BVN"
                          ? "Bank Verification Number"
                          : "National Identity Number"}
                      </span>
                    </label>
                  );
                })}
              </div>
              {fieldErrors.idType ? (
                <p
                  id="idType-error"
                  className="text-[0.8125rem] text-destructive"
                >
                  {fieldErrors.idType}
                </p>
              ) : null}
            </fieldset>

            {nigerianDefinition ? (
              <>
                {sandboxIdentifiers?.[nigerianDefinition.idType] ? (
                  <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-dashed border-primary/30 bg-secondary/40 px-3.5 py-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
                    <p>
                      Sandbox mode: use test {nigerianDefinition.label}{" "}
                      <span className="font-semibold tabular-nums text-foreground">
                        {sandboxIdentifiers[nigerianDefinition.idType]}
                      </span>
                      .
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        handleIdentifierChange(
                          sandboxIdentifiers[nigerianDefinition.idType] ?? "",
                        )
                      }
                      className="rounded-lg"
                    >
                      Use test {nigerianDefinition.label}
                    </Button>
                  </div>
                ) : null}
                <FormField
                  id="identifier"
                  label={nigerianDefinition.label}
                  error={fieldErrors.identifier}
                  hint={nigerianDefinition.help}
                >
                  <div className="relative">
                    <Input
                      id="identifier"
                      name="identifier"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={11}
                      placeholder={nigerianDefinition.placeholder}
                      value={identifier}
                      onChange={(event) =>
                        handleIdentifierChange(event.target.value)
                      }
                      aria-invalid={fieldErrors.identifier ? true : undefined}
                      aria-describedby={
                        fieldErrors.identifier
                          ? "identifier-error"
                          : "identifier-hint"
                      }
                      className={cn(
                        inputClass,
                        "pr-14 tabular-nums tracking-[0.12em]",
                      )}
                    />
                    <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-[0.75rem] font-medium tabular-nums text-muted-foreground">
                      {identifier.length}/11
                    </span>
                  </div>
                </FormField>
                <div className="flex items-start gap-2.5 rounded-xl border border-border/80 bg-secondary/45 px-3.5 py-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
                  <LockKeyhole
                    className="mt-0.5 size-4 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <p>
                    Your {nigerianDefinition.label} is encrypted and never
                    shown in full after submission. Only the last 4 digits
                    appear on your account.
                  </p>
                </div>
              </>
            ) : null}
          </>
        ) : (
          <>
            <FormField
              id="documentType"
              label={documentTypeField?.label ?? "Identity document"}
              error={fieldErrors.documentType}
              hint={documentTypeField?.help}
            >
              <div className="relative">
                <select
                  id="documentType"
                  name="documentType"
                  value={intl.documentType}
                  onChange={(event) =>
                    handleIntlChange("documentType", event.target.value)
                  }
                  aria-invalid={fieldErrors.documentType ? true : undefined}
                  aria-describedby={
                    fieldErrors.documentType
                      ? "documentType-error"
                      : "documentType-hint"
                  }
                  className={cn(
                    inputClass,
                    "appearance-none pr-11",
                    !intl.documentType && "text-muted-foreground",
                  )}
                >
                  <option value="" disabled>
                    Choose a document
                  </option>
                  {(documentTypeField?.options ?? []).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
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
              id="documentNumber"
              label={documentNumberField?.label ?? "Document number"}
              error={fieldErrors.documentNumber}
              hint={documentNumberField?.help}
            >
              <Input
                id="documentNumber"
                name="documentNumber"
                type="text"
                autoComplete="off"
                maxLength={documentNumberField?.maxLength ?? 40}
                placeholder={documentNumberField?.placeholder ?? "e.g. P12345678"}
                value={intl.documentNumber}
                onChange={(event) =>
                  handleIntlChange("documentNumber", event.target.value)
                }
                aria-invalid={fieldErrors.documentNumber ? true : undefined}
                aria-describedby={
                  fieldErrors.documentNumber
                    ? "documentNumber-error"
                    : "documentNumber-hint"
                }
                className={cn(inputClass, "uppercase")}
              />
            </FormField>
            <FormField
              id="dateOfBirth"
              label={dateOfBirthField?.label ?? "Date of birth"}
              error={fieldErrors.dateOfBirth}
              hint={dateOfBirthField?.help}
            >
              <Input
                id="dateOfBirth"
                name="dateOfBirth"
                type="date"
                max={new Date().toISOString().slice(0, 10)}
                value={intl.dateOfBirth}
                onChange={(event) =>
                  handleIntlChange("dateOfBirth", event.target.value)
                }
                aria-invalid={fieldErrors.dateOfBirth ? true : undefined}
                aria-describedby={
                  fieldErrors.dateOfBirth
                    ? "dateOfBirth-error"
                    : "dateOfBirth-hint"
                }
                className={inputClass}
              />
            </FormField>
            <FormField
              id="address"
              label={addressField?.label ?? "Residential address"}
              error={fieldErrors.address}
              hint={addressField?.help}
            >
              <Input
                id="address"
                name="address"
                type="text"
                autoComplete="street-address"
                maxLength={addressField?.maxLength ?? 200}
                placeholder={addressField?.placeholder}
                value={intl.address}
                onChange={(event) =>
                  handleIntlChange("address", event.target.value)
                }
                aria-invalid={fieldErrors.address ? true : undefined}
                aria-describedby={
                  fieldErrors.address ? "address-error" : "address-hint"
                }
                className={inputClass}
              />
            </FormField>
          </>
        )}
        <SubmitButton pending={busy === "start"} pendingLabel="Checking details…">
          Verify identity
        </SubmitButton>
      </form>
    );
  }

  function renderBody() {
    if (status === "approved") return renderApproved();
    if (status === "pending_review") return renderPending();

    if (
      verification &&
      (status === "in_progress" || status === "action_required")
    ) {
      if (
        stage === "awaiting_code" &&
        verification.requiresCode &&
        !verification.codeVerified
      ) {
        return renderCodeForm();
      }
      if (stage === "awaiting_liveness" && verification.requiresLiveness) {
        return renderLivenessForm();
      }
      if (stage === "pending_review") {
        return renderPending();
      }
      return (
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Your verification needs attention. Check the message above, or
            return to your dashboard and try again.
          </p>
          <ButtonAnchor
            href="/dashboard"
            variant="outline"
            className="h-12 w-full rounded-xl text-[0.95rem]"
          >
            Back to dashboard
          </ButtonAnchor>
        </div>
      );
    }

    return renderStartForm();
  }

  return (
    <div className="space-y-6">
      <section className={cardClass}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[0.8125rem] font-medium text-muted-foreground">
              Step 3 of 3 · Identity verification
            </p>
            <h1 className="mt-2 font-display text-[2.1rem] leading-[1.08] font-semibold tracking-[-0.03em] text-foreground sm:text-[2.35rem]">
              {heading}
            </h1>
          </div>
          <span
            className="inline-flex size-12 shrink-0 items-center justify-center rounded-2xl bg-secondary text-primary"
            aria-hidden="true"
          >
            <ShieldCheck className="size-6" />
          </span>
        </div>
        <p className="mt-2.5 text-[0.975rem] leading-relaxed text-muted-foreground">
          {description}
        </p>

        <KycStatusBanner
          status={status}
          statusLabel={kyc.statusLabel}
          actionMessage={kyc.actionMessage}
          nextStep={kyc.nextStep}
          className="mt-5"
        />

        <KycProgress
          flow={flow}
          verification={verification}
          status={status}
          className="mt-4"
        />

        {verification ? (
          <VerificationDetails
            verification={verification}
            className="mt-4"
          />
        ) : null}

        {error ? (
          <div className="mt-5">
            <FormBanner variant="error">{error}</FormBanner>
          </div>
        ) : null}

        <div className="mt-6">{renderBody()}</div>
      </section>

      <RestrictedActionNotice
        status={status}
        actionMessage={kyc.actionMessage}
        nextStep={kyc.nextStep}
        actionName="financial features"
      />
    </div>
  );
}
