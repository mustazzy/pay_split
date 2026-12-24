"use client";

import { useEffect } from "react";
import { RotateCw } from "lucide-react";
import { BrandLogo } from "@/components/auth/brand-mark";
import { FormBanner } from "@/components/auth/form-controls";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { logError } from "@/lib/security/logger";

export default function BeneficiariesError({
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
    <div className="flex min-h-svh flex-col bg-background">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-16 w-full max-w-[1440px] items-center px-4 sm:px-6 lg:px-9">
          <BrandLogo href="/dashboard" />
        </div>
      </header>
      <main
        id="main-content"
        className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-9 sm:px-6 lg:px-9"
      >
        <div className="max-w-xl">
          <p className="text-sm font-medium text-muted-foreground">
            Beneficiaries
          </p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground">
            Beneficiaries unavailable
          </h1>
          <div className="mt-6">
            <FormBanner variant="error">
              We couldn&apos;t load your beneficiaries. Your account is safe.
              Check your connection and try again.
            </FormBanner>
          </div>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <Button
              type="button"
              onClick={() => reset()}
              className="h-11 rounded-xl px-5 font-semibold"
            >
              <RotateCw data-icon="inline-start" aria-hidden="true" />
              Try again
            </Button>
            <ButtonLink
              href="/dashboard"
              variant="outline"
              className="h-11 rounded-xl px-5"
            >
              Back to dashboard
            </ButtonLink>
          </div>
        </div>
      </main>
    </div>
  );
}
