import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AppShell } from "@/components/app-shell/app-shell";
import { WalletCreateForm } from "@/components/wallets/wallet-create-form";
import { WalletsLoading } from "@/components/wallets/wallets-loading";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";

export const instant = false;

export const metadata: Metadata = {
  title: "New wallet",
};

export async function NewWalletContent() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in?next=%2Fwallets%2Fnew");

  return (
    <AppShell activeHref="/wallets" user={getAppShellUser(session)}>
      <div className="mx-auto max-w-2xl">
        <Link
          href="/wallets"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg text-[0.8125rem] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to wallets
        </Link>
        <div className="mt-2">
          <WalletCreateForm />
        </div>
      </div>
    </AppShell>
  );
}

export default function NewWalletPage() {
  return (
    <Suspense fallback={<WalletsLoading variant="form" />}>
      <NewWalletContent />
    </Suspense>
  );
}
