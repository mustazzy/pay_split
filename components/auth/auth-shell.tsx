import { BrandLogo } from "@/components/auth/brand-mark";
import { SplitPreview } from "@/components/auth/split-preview";

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-svh bg-background lg:grid lg:grid-cols-[minmax(0,0.94fr)_minmax(0,1.06fr)]">
      <aside className="auth-panel-texture relative hidden overflow-hidden bg-brand-forest text-brand-cream lg:flex lg:flex-col lg:justify-between lg:gap-10 lg:p-10 xl:p-14">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-40 -right-40 size-[28rem] rounded-full border border-brand-lime/15"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -right-20 size-[18rem] rounded-full border border-brand-lime/10"
        />

        <div className="relative">
          <BrandLogo tone="dark" />
        </div>

        <div className="relative max-w-[34rem]">
          <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-brand-lime/25 bg-brand-lime/10 px-3 py-1.5 text-[0.8125rem] font-medium text-brand-lime">
            <span className="size-1.5 rounded-full bg-brand-lime" aria-hidden="true" />
            Salary splitting, handled
          </p>
          <h2 className="font-display text-[2.75rem] leading-[1.04] font-semibold tracking-[-0.035em] text-balance xl:text-[3.25rem]">
            Every payday,
            <br />
            already sorted.
          </h2>
          <p className="mt-5 max-w-[29rem] text-[1.02rem] leading-relaxed text-brand-cream/70">
            Set your rules once. Your salary lands in your PaySplit account and
            moves to savings wallets and the people you support, automatically.
          </p>

          <div className="mt-9">
            <SplitPreview />
          </div>
        </div>

        <p className="relative max-w-[26rem] text-[0.8125rem] leading-relaxed text-brand-cream/45">
          No spreadsheets on payday. Every movement is recorded in one clear
          history you can check anytime.
        </p>
      </aside>

      <div className="flex min-h-svh flex-col">
        <header className="flex items-center justify-between px-5 pt-6 sm:px-8 lg:hidden">
          <BrandLogo />
        </header>

        <main className="flex flex-1 items-center justify-center px-5 py-10 sm:px-8 lg:px-12 xl:px-20">
          <div className="w-full max-w-[27rem]">{children}</div>
        </main>

        <footer className="px-5 pb-6 text-center text-xs text-muted-foreground sm:px-8 lg:hidden">
          PaySplit helps you split your salary with intent.
        </footer>
      </div>
    </div>
  );
}
