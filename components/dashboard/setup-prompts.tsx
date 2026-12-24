import { ArrowRight, CircleAlert, Info } from "lucide-react";
import { ButtonLink } from "@/components/ui/button-link";
import type { DashboardPromptView } from "@/lib/dashboard/view-types";

const cardClass =
  "rounded-[1.25rem] border border-border bg-card p-5 sm:p-6";

export function SetupPrompts({
  prompts,
}: {
  prompts: DashboardPromptView[];
}) {
  if (prompts.length === 0) return null;

  return (
    <section aria-labelledby="setup-prompts-heading" className={cardClass}>
      <h2
        id="setup-prompts-heading"
        className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
      >
        Next steps
      </h2>
      <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
        A few setup items will make your dashboard more useful.
      </p>
      <ul className="mt-4 flex flex-col gap-3">
        {prompts.map((prompt) => (
          <li
            key={prompt.key}
            className="rounded-xl border border-border bg-secondary/30 px-4 py-3.5"
          >
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-card text-primary">
                {prompt.tone === "action" ? (
                  <CircleAlert className="size-4" aria-hidden="true" />
                ) : (
                  <Info className="size-4" aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-foreground">
                  {prompt.title}
                </h3>
                <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
                  {prompt.description}
                </p>
                <ButtonLink
                  href={prompt.actionHref}
                  variant="outline"
                  className="mt-3 h-11 rounded-xl px-4"
                >
                  {prompt.actionLabel}
                  <ArrowRight className="size-4" aria-hidden="true" />
                </ButtonLink>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
