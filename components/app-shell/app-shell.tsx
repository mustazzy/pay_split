import { AppHeader } from "./app-header";
import type { AppShellUser } from "@/lib/auth/shell";

export function AppShell({
  activeHref,
  user,
  children,
}: {
  activeHref: string;
  user: AppShellUser;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:ring-2 focus:ring-ring focus:outline-none"
      >
        Skip to main content
      </a>
      <AppHeader activeHref={activeHref} user={user} />
      <main
        id="main-content"
        className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-7 sm:px-6 sm:py-9 lg:px-9"
      >
        {children}
      </main>
    </div>
  );
}
