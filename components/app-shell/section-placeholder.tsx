import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export function SectionPlaceholder({
  title,
  description,
  icon,
}: {
  title: string;
  description: string;
  icon: React.ReactNode;
}) {
  return (
    <section className="mx-auto max-w-2xl py-8 sm:py-14">
      <div className="rounded-2xl border border-border bg-card p-6 sm:p-10">
        <span className="inline-flex size-12 items-center justify-center rounded-xl bg-secondary text-primary">
          {icon}
        </span>
        <p className="mt-5 text-sm font-medium text-primary">Coming soon</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
          {title}
        </h1>
        <p className="mt-3 text-base leading-relaxed text-muted-foreground">
          {description}
        </p>
        <Link
          href="/dashboard"
          className="mt-7 inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-brand-blue-400 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card focus-visible:outline-none"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to dashboard
        </Link>
      </div>
    </section>
  );
}
