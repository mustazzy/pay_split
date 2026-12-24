import { BrandLogo } from "@/components/auth/brand-mark";
import { Skeleton } from "@/components/ui/skeleton";

function ShellHeader() {
  return (
    <header className="border-b border-border bg-card">
      <div className="mx-auto grid h-16 w-full max-w-[1440px] grid-cols-[1fr_auto] items-center px-4 sm:px-6 lg:grid-cols-[1fr_auto_1fr] lg:px-9">
        <BrandLogo href="/dashboard" />
        <div className="hidden justify-self-center lg:flex lg:items-center lg:gap-6">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 w-14" />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-10" />
          <Skeleton className="h-4 w-20" />
        </div>
        <div className="flex justify-self-end">
          <Skeleton className="size-11 rounded-xl" />
        </div>
      </div>
    </header>
  );
}

export function SplitRulesLoading({
  variant = "list",
}: {
  variant?: "list" | "form";
}) {
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <ShellHeader />
      <main
        id="main-content"
        aria-busy="true"
        aria-live="polite"
        className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-7 sm:px-6 sm:py-9 lg:px-9"
      >
        <span className="sr-only">
          {variant === "form"
            ? "Loading split rule form…"
            : "Loading your split rules…"}
        </span>
        {variant === "form" ? (
          <div className="mx-auto max-w-2xl">
            <Skeleton className="h-11 w-28" />
            <Skeleton className="mt-5 h-[32rem] rounded-[1.25rem]" />
          </div>
        ) : (
          <div className="max-w-6xl">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <Skeleton className="h-4 w-16" />
                <Skeleton className="mt-3 h-10 w-52 max-w-full" />
                <Skeleton className="mt-3 h-5 w-full max-w-md" />
              </div>
              <Skeleton className="h-12 w-36 rounded-xl" />
            </div>
            <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
              <div className="flex flex-col gap-4">
                <Skeleton className="h-11 w-full max-w-md rounded-xl" />
                <Skeleton className="h-48 rounded-[1.25rem]" />
                <Skeleton className="h-48 rounded-[1.25rem]" />
              </div>
              <div className="flex flex-col gap-6">
                <Skeleton className="h-64 rounded-[1.25rem]" />
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
