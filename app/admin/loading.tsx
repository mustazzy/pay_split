export default function AdminLoading() {
  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 py-7 sm:px-6 sm:py-9 lg:px-9">
      <div className="space-y-6" aria-busy="true" aria-label="Loading admin page">
        <div className="h-8 w-56 animate-pulse rounded-lg bg-muted" />
        <div className="h-4 w-96 max-w-full animate-pulse rounded bg-muted" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div
              key={index}
              className="h-28 animate-pulse rounded-[1.25rem] border border-border bg-card"
            />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-[1.25rem] border border-border bg-card" />
      </div>
    </div>
  );
}
