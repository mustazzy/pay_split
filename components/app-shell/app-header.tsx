"use client";

import { useState } from "react";
import Link from "next/link";
import { Menu } from "lucide-react";
import { BrandLogo } from "@/components/auth/brand-mark";
import { cn } from "@/lib/utils";
import type { AppShellUser } from "@/lib/auth/shell";
import { APP_NAV_ITEMS, isNavItemActive } from "./nav-items";
import { MobileNav } from "./mobile-nav";
import { UserMenu } from "./user-menu";

export function AppHeader({
  activeHref,
  user,
}: {
  activeHref: string;
  user: AppShellUser;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-card">
      <div className="mx-auto grid h-16 w-full max-w-[1440px] grid-cols-[1fr_auto] items-center px-4 sm:px-6 lg:grid-cols-[1fr_auto_1fr] lg:px-9">
        <div className="justify-self-start">
          <BrandLogo href="/dashboard" />
        </div>

        <nav
          aria-label="Primary"
          className="hidden h-full items-stretch gap-0.5 self-stretch lg:flex"
        >
          {APP_NAV_ITEMS.map((item) => {
            const active = isNavItemActive(item.href, activeHref);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative inline-flex h-full items-center px-3.5 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none",
                  active
                    ? "font-semibold text-foreground after:absolute after:right-3 after:bottom-0 after:left-3 after:h-0.5 after:rounded-full after:bg-primary"
                    : "font-medium text-gray-800 hover:bg-muted/70 hover:text-foreground",
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 justify-self-end">
          <div className="hidden lg:block">
            <UserMenu user={user} />
          </div>
          <button
            id="mobile-nav-trigger"
            type="button"
            aria-label="Open navigation menu"
            aria-controls="mobile-navigation"
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen(true)}
            className="inline-flex size-11 items-center justify-center rounded-xl border border-border text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:hidden"
          >
            <Menu className="size-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <MobileNav
        open={mobileOpen}
        onOpenChange={setMobileOpen}
        activeHref={activeHref}
        user={user}
      />
    </header>
  );
}
