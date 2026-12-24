import type { Metadata } from "next";
import { VerifyEmailView } from "@/components/auth/verify-email-view";

export const instant = false;

export const metadata: Metadata = {
  title: "Verify your email",
};

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  return (
    <VerifyEmailView
      verified={single(params.verified) === "1"}
      error={single(params.error)}
      initialEmail={single(params.email) ?? ""}
    />
  );
}
