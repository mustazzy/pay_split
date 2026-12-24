import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

/**
 * Admin pages share one guard: a missing session or a customer session is
 * redirected to the admin sign-in (admin APIs additionally return 401/403).
 */
export async function requireAdminPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || session.user.role !== "admin") {
    redirect("/admin/sign-in");
  }
  return session;
}
