const ALLOCATIONS = [
  { label: "Rent & bills", amount: "₦180,000", share: "30%", color: "#FF9538" },
  { label: "Family support", amount: "₦100,000", share: "17%", color: "#85CAF9" },
  { label: "Savings wallet", amount: "₦200,000", share: "33%", color: "#33A7F5" },
  { label: "Left to spend", amount: "₦120,000", share: "20%", color: "#F7F7F7" },
] as const;

export function SplitPreview() {
  return (
    <div className="w-full max-w-[420px] rounded-[1.75rem] border border-white/12 bg-white/[0.06] p-5 text-brand-cream shadow-[0_24px_80px_-32px_rgba(0,0,0,0.65)] backdrop-blur-sm sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[0.8125rem] text-brand-cream/65">Monthly salary</p>
          <p className="mt-1 font-display text-[2rem] leading-none font-semibold tracking-[-0.03em] tabular-nums">
            ₦600,000
          </p>
        </div>
        <span className="rounded-full border border-white/15 px-2.5 py-1 text-[0.7rem] font-medium text-brand-cream/70">
          Example payday
        </span>
      </div>

      <div
        className="mt-5 flex h-2.5 w-full overflow-hidden rounded-full bg-white/10"
        aria-hidden="true"
      >
        <span className="h-full w-[30%] bg-brand-amber" />
        <span className="h-full w-[17%] bg-brand-sage" />
        <span className="h-full w-[33%] bg-brand-lime" />
        <span className="h-full w-[20%] bg-brand-cream/80" />
      </div>

      <ul className="mt-5 space-y-3.5">
        {ALLOCATIONS.map((item) => (
          <li
            key={item.label}
            className="flex items-center justify-between gap-4 text-sm"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span
                className="size-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
                aria-hidden="true"
              />
              <span className="truncate text-brand-cream/80">{item.label}</span>
            </span>
            <span className="flex shrink-0 items-baseline gap-2 tabular-nums">
              <span className="font-medium">{item.amount}</span>
              <span className="w-9 text-right text-xs text-brand-cream/50">
                {item.share}
              </span>
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-5 flex items-center justify-between border-t border-white/10 pt-4 text-xs text-brand-cream/55">
        <span>Paid into your PaySplit account</span>
        <span className="inline-flex items-center gap-1.5 text-brand-lime">
          <span className="size-1.5 rounded-full bg-brand-lime" aria-hidden="true" />
          Split in seconds
        </span>
      </div>
    </div>
  );
}
