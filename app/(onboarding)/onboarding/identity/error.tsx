"use client";

import { useEffect } from "react";
import { RotateCw } from "lucide-react";
import { FormBanner } from "@/components/auth/form-controls";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { logError } from "@/lib/security/logger";
import { onboardingCardClass } from "@/lib/ui/surfaces";

export default function IdentityVerificationError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    logError(error);
  }, [error]);

  return (
    <section className={onboardingCardClass}>
      <p className="text-sm font-medium text-muted-foreground">
        Identity verification
      </p>
      <h1 className="mt-2 font-display text-[2.1rem] leading-[1.08] font-semibold tracking-[-0.03em] text-foreground sm:text-[2.35rem]">
        Verification unavailable
      </h1>
      <div className="mt-5">
        <FormBanner variant="error">
          We couldn&apos;t load your identity verification. Your saved progress
          is safe. Check your connection and try again.
        </FormBanner>
      </div>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <Button
          type="button"
          onClick={() => reset()}
          className="h-11 flex-1 rounded-xl px-5 font-semibold"
        >
          <RotateCw data-icon="inline-start" aria-hidden="true" />
          Try again
        </Button>
        <ButtonLink
          href="/dashboard"
          variant="outline"
          className="h-11 flex-1 rounded-xl px-5"
        >
          Back to dashboard
        </ButtonLink>
      </div>
    </section>
  );
}
