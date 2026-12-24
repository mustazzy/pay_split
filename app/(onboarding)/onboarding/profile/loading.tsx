import { Skeleton } from "@/components/ui/skeleton";
import { onboardingCardClass } from "@/lib/ui/surfaces";

export default function ProfileSetupLoading() {
  return (
    <section
      aria-busy="true"
      aria-live="polite"
      className={onboardingCardClass}
    >
      <span className="sr-only">Loading your profile…</span>
      <Skeleton className="h-4 w-32" />
      <Skeleton className="mt-3 h-10 w-64 max-w-full" />
      <Skeleton className="mt-3 h-5 w-full max-w-md" />
      <Skeleton className="mt-6 h-5 w-24" />
      <Skeleton className="mt-2 h-12 rounded-xl" />
      <Skeleton className="mt-5 h-5 w-28" />
      <Skeleton className="mt-2 h-12 rounded-xl" />
      <Skeleton className="mt-6 h-12 rounded-xl" />
    </section>
  );
}
