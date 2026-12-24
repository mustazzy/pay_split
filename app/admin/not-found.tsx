import Link from "next/link";

export default function AdminNotFound() {
  return (
    <div className="mx-auto flex min-h-svh w-full max-w-2xl flex-col items-center justify-center px-6 text-center">
      <p className="text-sm font-medium text-muted-foreground">Admin console</p>
      <h1 className="mt-2 font-display text-2xl font-semibold tracking-[-0.02em]">
        Not found
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">
        That user, transaction or admin run does not exist.
      </p>
      <Link
        href="/admin"
        className="mt-5 text-sm font-medium text-primary underline-offset-4 hover:underline"
      >
        Back to the admin overview
      </Link>
    </div>
  );
}
