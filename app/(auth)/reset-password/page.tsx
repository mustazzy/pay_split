import type { Metadata } from "next";
import {
  InvalidResetLink,
  ResetPasswordForm,
} from "@/components/auth/reset-password-form";

export const instant = false;

export const metadata: Metadata = {
  title: "Reset your password",
};

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const error = single(params.error);
  const token = single(params.token)?.trim();

  if (error) {
    return <InvalidResetLink expired={error === "INVALID_TOKEN"} />;
  }
  if (token) {
    return <ResetPasswordForm token={token} />;
  }
  return <InvalidResetLink />;
}
