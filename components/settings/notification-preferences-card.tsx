"use client";

import { useState } from "react";
import { Bell, Loader2 } from "lucide-react";
import { FormBanner } from "@/components/auth/form-controls";
import { Button } from "@/components/ui/button";
import { readApiError } from "@/lib/auth/validation";
import { settingsCardClass } from "@/lib/ui/surfaces";
import { cn } from "@/lib/utils";

export interface NotificationPreferences {
  notifySalaryReceived: boolean;
  notifySplitSummary: boolean;
  notifyReceipts: boolean;
}

type PreferenceKey = keyof NotificationPreferences;

const OPTIONS: ReadonlyArray<{
  key: PreferenceKey;
  title: string;
  description: string;
}> = [
  {
    key: "notifySalaryReceived",
    title: "Salary received",
    description: "Email me when a salary credit is confirmed.",
  },
  {
    key: "notifySplitSummary",
    title: "Monthly split summary",
    description: "Email me a summary after each split run.",
  },
  {
    key: "notifyReceipts",
    title: "Receipts",
    description: "Email me a receipt when money moves out of PaySplit.",
  },
];

export function NotificationPreferencesCard({
  initial,
}: {
  initial: NotificationPreferences;
}) {
  const [preferences, setPreferences] =
    useState<NotificationPreferences>(initial);
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function togglePreference(key: PreferenceKey, checked: boolean) {
    setPreferences((current) => ({ ...current, [key]: checked }));
    setFormError(null);
    setSuccess(null);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setFormError(null);
    setSuccess(null);
    try {
      const response = await fetch("/api/v1/profile/notifications", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(preferences),
      });
      const body = (await response.json().catch(() => null)) as {
        data?: { profile?: NotificationPreferences };
        error?: unknown;
      } | null;
      if (!response.ok) {
        const apiError = readApiError(body);
        if (response.status === 401) {
          setFormError(
            "Your session has expired. Sign in again to save your preferences.",
          );
        } else {
          setFormError(
            apiError.message ??
              "We couldn't save your notification preferences. Please try again.",
          );
        }
        return;
      }

      const profile = body?.data?.profile;
      if (!profile) {
        setFormError(
          "We couldn't save your notification preferences. Please try again.",
        );
        return;
      }

      setPreferences({
        notifySalaryReceived: Boolean(profile.notifySalaryReceived),
        notifySplitSummary: Boolean(profile.notifySplitSummary),
        notifyReceipts: Boolean(profile.notifyReceipts),
      });
      setSuccess(
        "Notification preferences saved. These choices only control optional emails and never change how your money moves.",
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
      id="notifications"
      aria-labelledby="notifications-heading"
      className={cn(settingsCardClass, "scroll-mt-24")}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[0.8125rem] font-medium text-muted-foreground">
            Notifications
          </p>
          <h2
            id="notifications-heading"
            className="mt-1 font-display text-xl font-semibold tracking-[-0.02em] text-foreground sm:text-[1.375rem]"
          >
            Email preferences
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
            Choose which optional account emails you want to receive. Changes
            here never affect how a split runs or when money moves.
          </p>
        </div>
        <span
          className="hidden size-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-primary sm:inline-flex"
          aria-hidden="true"
        >
          <Bell className="size-5" />
        </span>
      </div>

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        {formError ? <FormBanner variant="error">{formError}</FormBanner> : null}
        {success ? <FormBanner variant="success">{success}</FormBanner> : null}

        <div className="divide-y divide-border/70 rounded-2xl border border-border bg-secondary/20 px-4">
          {OPTIONS.map((option) => (
            <label
              key={option.key}
              htmlFor={option.key}
              className="flex min-h-11 cursor-pointer items-start justify-between gap-4 py-4"
            >
              <span className="min-w-0">
                <span
                  id={`${option.key}-label`}
                  className="block text-sm font-medium text-foreground"
                >
                  {option.title}
                </span>
                <span
                  id={`${option.key}-description`}
                  className="mt-1 block text-[0.8125rem] leading-relaxed text-muted-foreground"
                >
                  {option.description}
                </span>
              </span>
              <input
                id={option.key}
                name={option.key}
                type="checkbox"
                checked={preferences[option.key]}
                onChange={(event) =>
                  togglePreference(option.key, event.target.checked)
                }
                disabled={pending}
                aria-labelledby={`${option.key}-label`}
                aria-describedby={`${option.key}-description`}
                className="mt-0.5 size-5 shrink-0 cursor-pointer rounded border-input accent-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
              />
            </label>
          ))}
        </div>

        <div className="rounded-xl border border-border bg-secondary/45 px-4 py-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
          <span className="font-medium text-foreground">Always on:</span>{" "}
          account and security notices, verification results, password resets,
          and failed transfer alerts. These service messages cannot be turned
          off.
        </div>

        <Button
          type="submit"
          disabled={pending}
          className="h-11 rounded-xl px-5 font-semibold"
        >
          {pending ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : null}
          {pending ? "Saving…" : "Save preferences"}
        </Button>
      </form>
    </section>
  );
}
