"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Landmark,
  Loader2,
  RefreshCw,
  Share2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { readApiError } from "@/lib/auth/validation";
import type { SalaryAccountView } from "@/lib/salary-accounts/view-types";
import { cn } from "@/lib/utils";

interface ApiFailure {
  ok: false;
  status: number;
  message: string;
  code?: string;
}

type ApiResult<T> = { ok: true; data: T } | ApiFailure;

async function requestJson<T>(
  url: string,
  init?: RequestInit,
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = init ? await fetch(url, init) : await fetch(url);
  } catch {
    return {
      ok: false,
      status: 0,
      message: "We couldn't reach PaySplit. Check your connection and try again.",
    };
  }

  const body = (await response.json().catch(() => null)) as {
    data?: T;
    error?: { message?: string; code?: string };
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

function accountDetailsText(account: SalaryAccountView): string {
  return [
    "PaySplit salary account",
    account.bankName ? `Bank: ${account.bankName}` : null,
    account.accountName ? `Account name: ${account.accountName}` : null,
    account.accountNumber
      ? `Account number: ${account.accountNumber}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy copy path.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(area);
    return copied;
  } catch {
    return false;
  }
}

const cardClass =
  "rounded-[1.5rem] border border-border bg-card p-6 sm:p-8";

export function SalaryAccountCard({
  initialAccount,
}: {
  initialAccount: SalaryAccountView | null;
}) {
  const [account, setAccount] = useState<SalaryAccountView | null>(
    initialAccount,
  );
  const [busy, setBusy] = useState<"provision" | "refresh" | null>(
    initialAccount ? null : "provision",
  );
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const autoStarted = useRef(false);

  const provision = useCallback(async () => {
    setBusy("provision");
    setError(null);
    setErrorCode(null);
    const result = await requestJson<{ salaryAccount: SalaryAccountView }>(
      "/api/v1/salary-account",
      { method: "POST" },
    );
    if (result.ok) {
      setAccount(result.data.salaryAccount);
    } else {
      setErrorCode(result.code ?? null);
      setError(
        result.status === 401
          ? "Your session has expired. Sign in again to continue."
          : result.message,
      );
    }
    setBusy(null);
  }, []);

  useEffect(() => {
    if (initialAccount || autoStarted.current) return;
    autoStarted.current = true;
    void provision();
  }, [initialAccount, provision]);

  const refresh = useCallback(async () => {
    setBusy("refresh");
    setError(null);
    setErrorCode(null);
    const result = await requestJson<{ salaryAccount: SalaryAccountView | null }>(
      "/api/v1/salary-account?refresh=1",
    );
    if (result.ok) {
      setAccount(result.data.salaryAccount);
    } else {
      setErrorCode(result.code ?? null);
      setError(
        result.status === 401
          ? "Your session has expired. Sign in again to continue."
          : result.message,
      );
    }
    setBusy(null);
  }, []);

  const copyDetails = useCallback(async () => {
    if (!account?.accountNumber) return;
    const ok = await copyToClipboard(accountDetailsText(account));
    setNotice(ok ? null : "Couldn't copy automatically. Select the details to copy.");
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }, [account]);

  const shareDetails = useCallback(async () => {
    if (!account?.accountNumber) return;
    const text = accountDetailsText(account);
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "PaySplit salary account",
          text,
        });
        return;
      } catch (shareError) {
        if (
          shareError instanceof DOMException &&
          shareError.name === "AbortError"
        ) {
          return;
        }
      }
    }
    const ok = await copyToClipboard(text);
    setNotice(
      ok
        ? "Account details copied. Paste them to share with your employer."
        : "Couldn't share automatically. Select the details to copy.",
    );
  }, [account]);

  if (!account && busy === "provision") {
    return (
      <section aria-labelledby="salary-account-heading" className={cardClass}>
        <div className="inline-flex size-12 items-center justify-center rounded-2xl bg-secondary text-primary">
          <Loader2 className="size-6 animate-spin" aria-hidden="true" />
        </div>
        <h2
          id="salary-account-heading"
          className="mt-4 font-display text-xl font-semibold tracking-[-0.02em]"
        >
          Setting up your salary account
        </h2>
        <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
          We&apos;re reserving your dedicated account with our banking partner.
          This usually takes a moment.
        </p>
      </section>
    );
  }

  if (!account) {
    const providerUnavailable =
      errorCode === "SALARY_ACCOUNT_PROVIDER_UNAVAILABLE" ||
      errorCode === "SALARY_ACCOUNT_UNAVAILABLE";
    return (
      <section aria-labelledby="salary-account-heading" className={cardClass}>
        <div className="inline-flex size-12 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
          <AlertCircle className="size-6" aria-hidden="true" />
        </div>
        <h2
          id="salary-account-heading"
          className="mt-4 font-display text-xl font-semibold tracking-[-0.02em]"
        >
          {providerUnavailable
            ? "Provider temporarily unavailable"
            : "Salary account setup paused"}
        </h2>
        <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
          {error ??
            "We couldn't start setting up your salary account. Try again in a moment."}
        </p>
        {providerUnavailable ? (
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
            Your salary account was not created. You can try setting it up
            again in a moment, or check back later.
          </p>
        ) : null}
        <Button
          type="button"
          onClick={() => void provision()}
          disabled={busy !== null}
          className="mt-5 h-11 rounded-xl px-5 font-semibold"
        >
          {busy === "provision" ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw aria-hidden="true" />
          )}
          Try again
        </Button>
      </section>
    );
  }

  if (account.status === "pending") {
    return (
      <section aria-labelledby="salary-account-heading" className={cardClass}>
        <div className="inline-flex size-12 items-center justify-center rounded-2xl bg-warning-muted text-warning">
          <Loader2 className="size-6 animate-spin" aria-hidden="true" />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <h2
            id="salary-account-heading"
            className="font-display text-xl font-semibold tracking-[-0.02em]"
          >
            Setting up your salary account
          </h2>
          <span className="inline-flex items-center rounded-full bg-warning-muted px-2 py-0.5 text-[0.72rem] font-medium text-warning">
            {account.statusLabel}
          </span>
        </div>
        <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
          Our banking partner is still reserving your dedicated account. Check
          back shortly. Your account details will appear here as soon as
          they&apos;re ready.
        </p>
        {error ? (
          <p className="mt-3 text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          onClick={() => void refresh()}
          disabled={busy !== null}
          className="mt-5 h-11 rounded-xl px-5"
        >
          {busy === "refresh" ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw aria-hidden="true" />
          )}
          Refresh status
        </Button>
      </section>
    );
  }

  if (account.status === "failed") {
    const providerUnavailable =
      account.failureReason === "no_gateway_available" ||
      account.failureReason === "product_disabled" ||
      account.failureReason === "virtual_accounts_not_available_for_split";
    return (
      <section aria-labelledby="salary-account-heading" className={cardClass}>
        <div className="inline-flex size-12 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
          <AlertCircle className="size-6" aria-hidden="true" />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <h2
            id="salary-account-heading"
            className="font-display text-xl font-semibold tracking-[-0.02em]"
          >
            {providerUnavailable
              ? "Provider temporarily unavailable"
              : "We couldn't finish setting up your salary account"}
          </h2>
          <span className="inline-flex items-center rounded-full bg-destructive/10 px-2 py-0.5 text-[0.72rem] font-medium text-destructive">
            {account.statusLabel}
          </span>
        </div>
        <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
          {account.failureMessage ??
            "We couldn't set up your salary account. Please try again."}
        </p>
        {providerUnavailable ? (
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
            Your salary account is not ready yet. You can try setup again in a
            moment, or check back later.
          </p>
        ) : null}
        {error ? (
          <p className="mt-3 text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <Button
          type="button"
          onClick={() => void provision()}
          disabled={busy !== null}
          className="mt-5 h-11 rounded-xl px-5 font-semibold"
        >
          {busy === "provision" ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw aria-hidden="true" />
          )}
          Try again
        </Button>
      </section>
    );
  }

  if (account.status === "deallocated") {
    return (
      <section aria-labelledby="salary-account-heading" className={cardClass}>
        <div className="inline-flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
          <Landmark className="size-6" aria-hidden="true" />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <h2
            id="salary-account-heading"
            className="font-display text-xl font-semibold tracking-[-0.02em]"
          >
            Salary account closed
          </h2>
          <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[0.72rem] font-medium text-muted-foreground">
            {account.statusLabel}
          </span>
        </div>
        <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
          This salary account has been closed and can no longer receive
          payments. Contact support if you need help opening a new one.
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="salary-account-heading" className={cardClass}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="inline-flex size-12 items-center justify-center rounded-2xl bg-secondary text-primary">
          <Landmark className="size-6" aria-hidden="true" />
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-success-muted px-2.5 py-1 text-[0.72rem] font-medium text-success">
          <Check className="size-3.5" aria-hidden="true" />
          {account.statusLabel}
        </span>
      </div>
      <h2
        id="salary-account-heading"
        className="mt-4 font-display text-xl font-semibold tracking-[-0.02em]"
      >
        Your salary account
      </h2>
      <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
        Share these details with your employer or payroll team so your salary
        is paid directly into PaySplit.
      </p>

      <dl className="mt-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-secondary/35 px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Bank
          </dt>
          <dd className="mt-1 text-sm font-semibold text-foreground">
            {account.bankName ?? "Not available"}
          </dd>
        </div>
        <div className="rounded-2xl border border-border bg-secondary/35 px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Account name
          </dt>
          <dd className="mt-1 text-sm font-semibold text-foreground">
            {account.accountName ?? "Not available"}
          </dd>
        </div>
        <div className="rounded-2xl border border-border bg-secondary/35 px-4 py-3">
          <dt className="text-[0.75rem] font-medium text-muted-foreground">
            Account number
          </dt>
          <dd className="mt-1 font-display text-lg font-semibold tabular-nums tracking-[0.04em] text-foreground">
            {account.accountNumber ?? "Not available"}
          </dd>
        </div>
      </dl>

      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        <Button
          type="button"
          onClick={() => void copyDetails()}
          className="h-11 rounded-xl px-5 font-semibold"
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? "Copied" : "Copy details"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => void shareDetails()}
          className="h-11 rounded-xl px-5"
        >
          <Share2 aria-hidden="true" />
          Share details
        </Button>
      </div>
      <p
        aria-live="polite"
        className={cn(
          "mt-3 text-sm text-muted-foreground",
          notice ? "block" : "sr-only",
        )}
      >
        {notice ?? "Account details copied."}
      </p>
    </section>
  );
}
