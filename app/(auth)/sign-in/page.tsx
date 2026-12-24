import type { Metadata } from "next";
import { SignInForm } from "@/components/auth/sign-in-form";
import { sanitizeNextPath } from "@/lib/auth/validation";

export const instant = false;

export const metadata: Metadata = {
  title: "Sign in",
};

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const redirectTo = sanitizeNextPath(single(params.next));
  return <SignInForm redirectTo={redirectTo} />;
}
