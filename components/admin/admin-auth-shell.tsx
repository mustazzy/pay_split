import { BrandLogo } from "@/components/auth/brand-mark";

export function AdminAuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 pt-6 sm:px-8">
        <BrandLogo href="/admin" />
        <span className="rounded-full border border-border bg-secondary px-3 py-1 text-xs font-medium text-muted-foreground">
          Admin console
        </span>
      </header>
      <main className="flex flex-1 items-center justify-center px-5 py-10 sm:px-8">
        <div className="w-full max-w-[27rem]">{children}</div>
      </main>
      <p className="px-5 pb-6 text-center text-xs text-muted-foreground sm:px-8">
        Authorized PaySplit administrators only.
      </p>
    </div>
  );
}
