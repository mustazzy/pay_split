"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-2xl flex-col items-center justify-center px-6 text-center">
      <p className="text-sm font-medium text-muted-foreground">Admin console</p>
      <h1 className="mt-2 font-display text-2xl font-semibold tracking-[-0.02em]">
        Something went wrong
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">
        We couldn&apos;t load this admin page. Try again, and if the problem
        continues, check the server logs.
      </p>
      <Button type="button" className="mt-5" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
