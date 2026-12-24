import Link from "next/link";
import { BrandLogo } from "@/components/auth/brand-mark";
import { AdminSignOutButton } from "./admin-sign-out-button";

export function AdminShell({
  activeHref,
  user,
  children,
}: {
  activeHref: string;
  user: { firstName: string };
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <a
        href="#admin-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:ring-2 focus:ring-ring focus:outline-none"
      >
        Skip to main content
      </a>
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-9">
          <div className="flex items-center gap-3">
            <BrandLogo href="/admin" />
            <span className="rounded-full border border-border bg-secondary px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              Admin
            </span>
          </div>
          <nav aria-label="Admin" className="flex flex-wrap items-center gap-1">
            {[
              { href: "/admin", label: "Overview" },
              { href: "/admin/users", label: "Users" },
              { href: "/admin/transactions", label: "Transactions" },
              { href: "/admin/payin", label: "Pay-in" },
              { href: "/admin/runs", label: "Runs" },
              { href: "/admin/settings", label: "Settings" },
            ].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={
                  activeHref === item.href ||
                  (item.href !== "/admin" &&
                    activeHref.startsWith(`${item.href}/`))
                    ? "page"
                    : undefined
                }
                className="rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=page]:text-foreground"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-3">
            <span className="text-sm text-muted-foreground">
              {user.firstName}
            </span>
            <AdminSignOutButton />
          </div>
        </div>
      </header>
      <main
        id="admin-content"
        className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-7 sm:px-6 sm:py-9 lg:px-9"
      >
        {children}
      </main>
    </div>
  );
}
