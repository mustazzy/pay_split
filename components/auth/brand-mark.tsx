import Link from "next/link";
import { cn } from "@/lib/utils";

export function BrandGlyph({
  className,
}: {
  className?: string;
  tone?: "light" | "dark";
}) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      className={cn("size-8 shrink-0", className)}
    >
      <path
        d="M4.5 27.5 27.5 4.5"
        fill="none"
        stroke="#33A7F5"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="16" cy="16" r="12" fill="#33A7F5" />
      <path
        d="M7.51 24.49 24.49 7.51"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function BrandLogo({
  tone = "light",
  className,
  href = "/",
  onClick,
}: {
  tone?: "light" | "dark";
  className?: string;
  href?: string;
  onClick?: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-label="PaySplit home"
      className={cn(
        "inline-flex items-center gap-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        tone === "dark"
          ? "text-brand-cream focus-visible:ring-brand-lime focus-visible:ring-offset-brand-forest"
          : "text-foreground",
        className,
      )}
    >
      <BrandGlyph className="size-[30px]" />
      <span className="font-display text-[1.125rem] leading-none font-medium tracking-[-0.015em]">
        Paysplit
      </span>
    </Link>
  );
}
