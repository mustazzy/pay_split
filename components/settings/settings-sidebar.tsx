const SECTION_LINKS = [
  { href: "#profile", label: "Profile details" },
  { href: "#verification", label: "Verification status" },
  { href: "#salary-account", label: "Salary account" },
  { href: "#payday", label: "Expected salary date" },
  { href: "#notifications", label: "Notifications" },
  { href: "#security", label: "Security" },
] as const;

export function SettingsSidebar({
  maskedEmail,
  verificationLabel,
  identityLabel,
}: {
  maskedEmail: string;
  verificationLabel: string;
  identityLabel: string | null;
}) {
  return (
    <aside
      aria-labelledby="settings-sidebar-heading"
      className="hidden lg:sticky lg:top-24 lg:block"
    >
      <div className="rounded-[1.25rem] border border-border bg-card p-6">
        <h2
          id="settings-sidebar-heading"
          className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
        >
          On this page
        </h2>
        <nav aria-label="Settings sections" className="mt-3">
          <ul className="flex flex-col gap-1">
            {SECTION_LINKS.map((link) => (
              <li key={link.href}>
                <a
                  href={link.href}
                  className="inline-flex min-h-11 w-full items-center rounded-xl px-3 text-sm font-medium text-gray-800 transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-4 border-t border-border pt-4">
          <p className="text-[0.75rem] font-medium text-muted-foreground">
            Signed in as
          </p>
          <p className="mt-1 truncate text-sm font-medium text-foreground">
            {maskedEmail}
          </p>
          <dl className="mt-3 grid gap-2 text-[0.8125rem]">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Verification</dt>
              <dd className="text-right font-medium text-foreground">
                {verificationLabel}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Identity</dt>
              <dd className="truncate text-right font-medium tabular-nums text-foreground">
                {identityLabel ?? "Not submitted"}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="mt-4 rounded-[1.25rem] border border-border bg-secondary/45 p-5">
        <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
          PaySplit will never ask for your BVN, NIN, password, or one-time
          codes by email or phone.
        </p>
      </div>
    </aside>
  );
}
