"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { LogOut, X } from "lucide-react";
import { BrandLogo } from "@/components/auth/brand-mark";
import { useSignOut } from "@/components/auth/use-sign-out";
import { cn } from "@/lib/utils";
import type { AppShellUser } from "@/lib/auth/shell";
import { APP_NAV_ITEMS, isNavItemActive } from "./nav-items";

export function MobileNav({
  open,
  onOpenChange,
  activeHref,
  user,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeHref: string;
  user: AppShellUser;
}) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const { pending, error, signOut } = useSignOut();
  const initial = user.firstName.charAt(0).toUpperCase();

  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onOpenChange(false);
        document.getElementById("mobile-nav-trigger")?.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onOpenChange]);

  if (!open) return null;

  function close() {
    onOpenChange(false);
    document.getElementById("mobile-nav-trigger")?.focus();
  }

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div
        aria-hidden="true"
        onClick={close}
        className="absolute inset-0 bg-[#071e2d]/45 backdrop-blur-[2px]"
      />
      <div
        id="mobile-navigation"
        role="dialog"
        aria-modal="true"
        aria-label="Main navigation"
        className="absolute inset-y-0 right-0 flex w-[min(21rem,90vw)] flex-col bg-card shadow-[-24px_0_60px_-28px_rgba(7,30,45,0.4)]"
      >
        <div className="flex h-16 items-center justify-between border-b border-border px-4">
          <BrandLogo href="/dashboard" onClick={close} />
          <button
            ref={closeButtonRef}
            type="button"
            onClick={close}
            aria-label="Close navigation menu"
            className="inline-flex size-11 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-center gap-3 border-b border-border px-5 py-4">
          <span
            aria-hidden="true"
            className="inline-flex size-10 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground"
          >
            {initial}
          </span>
          <div>
            <p className="text-xs text-muted-foreground">Signed in as</p>
            <p className="text-sm font-medium text-foreground">{user.firstName}</p>
          </div>
        </div>

        <nav
          aria-label="Mobile primary"
          className="flex-1 overflow-y-auto px-3 py-3"
        >
          <ul className="flex flex-col gap-1">
            {APP_NAV_ITEMS.map((item) => {
              const active = isNavItemActive(item.href, activeHref);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={close}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      active
                        ? "bg-secondary text-secondary-foreground"
                        : "text-gray-800 hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <Icon
                      className={cn(
                        "size-[1.1rem] shrink-0",
                        active ? "text-primary" : "text-muted-foreground",
                      )}
                      aria-hidden="true"
                    />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="border-t border-border p-4">
          <button
            type="button"
            disabled={pending}
            onClick={() => void signOut()}
            className="flex min-h-11 w-full items-center gap-2.5 rounded-xl border border-border px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
          >
            <LogOut className="size-4 text-muted-foreground" aria-hidden="true" />
            {pending ? "Signing out…" : "Sign out"}
          </button>
          {error ? (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
