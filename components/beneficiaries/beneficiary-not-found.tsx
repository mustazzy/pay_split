import { UserRoundX } from "lucide-react";
import { ButtonLink } from "@/components/ui/button-link";

export function BeneficiaryNotFound() {
  return (
    <section className="mx-auto max-w-2xl py-8 sm:py-14">
      <div className="rounded-[1.25rem] border border-border bg-card p-6 text-center sm:p-10">
        <span className="mx-auto inline-flex size-12 items-center justify-center rounded-xl bg-secondary text-primary">
          <UserRoundX className="size-5" aria-hidden="true" />
        </span>
        <h1 className="mt-5 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground">
          Beneficiary not found
        </h1>
        <p className="mx-auto mt-3 max-w-md text-[0.95rem] leading-relaxed text-muted-foreground">
          This beneficiary does not exist, was removed, or is not available to
          your account.
        </p>
        <ButtonLink
          href="/beneficiaries"
          className="mt-6 h-11 rounded-xl px-5 font-semibold"
        >
          Back to beneficiaries
        </ButtonLink>
      </div>
    </section>
  );
}
