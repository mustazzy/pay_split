import { Skeleton } from "@/components/ui/skeleton";
import { onboardingCardClass } from "@/lib/ui/surfaces";

export default function IdentityVerificationLoading() {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className={onboardingCardClass}
    >
      <span className="sr-only">Loading identity verification…</span>
      <div className="flex items-start justify-between gap-4">
        <div className="w-full">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="mt-3 h-10 w-72 max-w-full" />
        </div>
        <Skeleton className="size-12 shrink-0 rounded-2xl" />
      </div>
      <Skeleton className="mt-3 h-5 w-full max-w-md" />
      <Skeleton className="mt-5 h-24 rounded-2xl" />
      <Skeleton className="mt-4 h-11 rounded-2xl" />
      <Skeleton className="mt-6 h-12 rounded-xl" />
      <Skeleton className="mt-3 h-12 rounded-xl" />
    </div>
  );
}
