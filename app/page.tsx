import { ButtonLink } from "@/components/ui/button-link";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-6 py-24 text-center">
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium text-muted-foreground">PaySplit</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Your salary, split automatically.
        </h1>
        <p className="mx-auto max-w-md text-muted-foreground">
          Route your salary into savings wallets and the people you support,
          every pay day.
        </p>
      </div>
      <div className="flex gap-3">
        <ButtonLink href="/sign-in">Sign in</ButtonLink>
        <ButtonLink href="/register" variant="outline">
          Create account
        </ButtonLink>
      </div>
    </main>
  );
}
