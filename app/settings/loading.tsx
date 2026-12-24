import { BrandLogo } from "@/components/auth/brand-mark";
import { Skeleton } from "@/components/ui/skeleton";

export default function SettingsLoading() {
  return (
    <div className="flex min-h-svh flex-col bg-background">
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
            <Skeleton className="h-11 w-28 rounded-xl" />
          </div>
        </div>
      </header>
      <main
        id="main-content"
        aria-busy="true"
        aria-live="polite"
        className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-7 sm:px-6 sm:py-9 lg:px-9"
      >
        <span className="sr-only">Loading settings…</span>
        <div className="max-w-6xl">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="mt-3 h-10 w-48 max-w-full" />
          <Skeleton className="mt-3 h-5 w-full max-w-xl" />
          <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
            <div className="flex flex-col gap-6">
              <Skeleton className="h-64 rounded-[1.25rem]" />
              <Skeleton className="h-72 rounded-[1.25rem]" />
              <Skeleton className="h-56 rounded-[1.25rem]" />
            </div>
            <div className="flex flex-col gap-4">
              <Skeleton className="h-80 rounded-[1.25rem]" />
              <Skeleton className="h-24 rounded-[1.25rem]" />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
