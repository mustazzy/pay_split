"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  FormBanner,
  SubmitButton,
  TextField,
} from "@/components/auth/form-controls";
import { readApiError } from "@/lib/auth/validation";
import { parseMajorUnitsToMinor } from "@/lib/format/money";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";

export function AdminPayInForm({
  userId,
  currency,
}: {
  userId: string;
  currency: string;
}) {
  const router = useRouter();
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseMajorUnitsToMinor(amount);
    if (!parsed.ok) {
      setError(parsed.error);
      focusFirstInvalid();
      return;
    }
    setError(undefined);
    setFormError(null);
    setPending(true);
    try {
      const response = await fetch("/api/v1/admin/payins", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          userId,
          amountMinor: parsed.amountMinor,
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        data?: { run?: { id?: string } };
        error?: unknown;
      } | null;
      if (!response.ok) {
        const apiError = readApiError(body);
        if (apiError.fields?.amountMinor) {
          setError(apiError.fields.amountMinor);
          focusFirstInvalid();
        }
        setFormError(
          response.status === 429
            ? (apiError.message ?? "Too many pay-in attempts. Try again shortly.")
            : (apiError.message ??
                "The test pay-in could not be submitted. Please try again."),
        );
        return;
      }
      const runId = body?.data?.run?.id;
      if (!runId) {
        setFormError("The pay-in was submitted but no run could be loaded.");
        return;
      }
      router.push(`/admin/runs/${runId}`);
      router.refresh();
    } catch {
      setFormError(
        "We couldn't reach PaySplit. Check your connection and try again.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate className="mt-5 space-y-5">
      {formError ? <FormBanner variant="error">{formError}</FormBanner> : null}

      <TextField
        id="amount"
        name="amount"
        label={`Salary amount (${currency})`}
        inputMode="decimal"
        autoComplete="off"
        placeholder="50000"
        hint="Enter the gross salary amount. PaySplit records it in whole minor units."
        value={amount}
        onChange={(event) => {
          setAmount(event.target.value);
          setError(undefined);
          setFormError(null);
        }}
        error={error}
        disabled={pending}
      />

      <SubmitButton pending={pending} pendingLabel="Submitting test pay-in…">
        Submit test pay-in
      </SubmitButton>
    </form>
  );
}
