import { AdminAuthShell } from "@/components/admin/admin-auth-shell";

export default function AdminAuthLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return <AdminAuthShell>{children}</AdminAuthShell>;
}
