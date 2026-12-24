import type { Metadata } from "next";
import {
  InvalidResetLink,
  ResetPasswordForm,
} from "@/components/auth/reset-password-form";

export const instant = false;

export const metadata: Metadata = {
  title: "Choose a new admin password",
};

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function AdminResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const error = single(params.error);
  const token = single(params.token)?.trim();

  if (error) {
    return (
      <InvalidResetLink
        expired={error === "INVALID_TOKEN"}
        signInHref="/admin/sign-in"
        forgotHref="/admin/forgot-password"
      />
    );
  }
  if (token) {
    return (
      <ResetPasswordForm
        token={token}
        signInHref="/admin/sign-in"
        forgotHref="/admin/forgot-password"
      />
    );
  }
  return (
    <InvalidResetLink
      signInHref="/admin/sign-in"
      forgotHref="/admin/forgot-password"
    />
  );
}
