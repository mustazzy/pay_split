import type { Metadata } from "next";
import { AdminSignInForm } from "@/components/admin/admin-sign-in-form";

export const instant = false;

export const metadata: Metadata = {
  title: "Admin sign in",
};

export default function AdminSignInPage() {
  return <AdminSignInForm />;
}
