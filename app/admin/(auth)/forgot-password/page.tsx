import type { Metadata } from "next";
import { AdminForgotPasswordForm } from "@/components/admin/admin-forgot-password-form";

export const metadata: Metadata = {
  title: "Reset admin password",
};

export default function AdminForgotPasswordPage() {
  return <AdminForgotPasswordForm />;
}
