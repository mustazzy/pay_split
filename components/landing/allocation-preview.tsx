const currency = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  maximumFractionDigits: 0,
});

const salary = 485_000;
const allocations = [
  {
    priority: 1,
    name: "Rent wallet",
    rule: "30% of salary",
    amount: 145_500,
    share: 30,
    fill: "bg-brand-blue-500",
  },
  {
    priority: 2,
    name: "School fees",
    rule: "Fixed amount",
    amount: 68_500,
    share: 14.1,
    fill: "bg-brand-blue-800",
  },
  {
    priority: 3,
    name: "Family support",
    rule: "15% of salary",
    amount: 72_750,
    share: 15,
    fill: "bg-brand-green",
  },
];
const remainder = salary - allocations.reduce((sum, row) => sum + row.amount, 0);

export function AllocationPreview() {
  return (
    <figure className="w-full rounded-2xl border border-border bg-card p-5 sm:p-6">
      <figcaption className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-muted-foreground">
            Example payday
          </p>
          <p className="mt-1 font-display text-2xl font-semibold tracking-[-0.02em] text-foreground">
            Salary received
          </p>
        </div>
        <p className="font-display text-xl font-semibold tracking-[-0.02em] text-foreground tabular-nums">
          {currency.format(salary)}
        </p>
      </figcaption>

      <div
        aria-hidden="true"
        className="mt-5 flex h-2.5 overflow-hidden rounded-full bg-border"
      >
        {allocations.map((row) => (
          <span
            key={row.name}
            className={row.fill}
            style={{ width: `${row.share}%` }}
          />
        ))}
        <span
          className="bg-border"
          style={{
            width: `${100 - allocations.reduce((sum, row) => sum + row.share, 0)}%`,
          }}
        />
      </div>

      <ul className="mt-5 divide-y divide-border">
        {allocations.map((row) => (
          <li key={row.name} className="flex items-center gap-3 py-3">
            <span
              aria-hidden="true"
              className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold text-foreground tabular-nums"
            >
              {row.priority}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-foreground">
                {row.name}
              </span>
              <span className="block text-xs text-muted-foreground">
                {row.rule}
              </span>
            </span>
            <span className="text-sm font-medium text-foreground tabular-nums">
              {currency.format(row.amount)}
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-1 flex items-center justify-between gap-4 rounded-xl bg-muted/60 px-3 py-3">
        <span>
          <span className="block text-sm font-medium text-foreground">
            Left in salary account
          </span>
          <span className="block text-xs text-muted-foreground">
            Available for the next rule or a move
          </span>
        </span>
        <span className="text-sm font-semibold text-foreground tabular-nums">
          {currency.format(remainder)}
        </span>
      </div>

      <p className="mt-4 text-xs text-muted-foreground">
        Illustrative amounts. Your own rules decide where your salary goes.
      </p>
    </figure>
  );
}