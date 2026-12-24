import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AdminProfileForm } from "@/components/admin/admin-profile-form";
import { AdminShell } from "@/components/admin/admin-shell";
import { SecurityPasswordCard } from "@/components/settings/security-password-card";
import { getAdminProfile } from "@/lib/admin/service";
import { auth } from "@/lib/auth";

export const instant = false;

export const metadata: Metadata = {
  title: "Admin settings",
};

export default async function AdminSettingsPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || session.user.role !== "admin") {
    redirect("/admin/sign-in");
  }

  const profile = await getAdminProfile(session.user.id);
  if (!profile) {
    redirect("/admin/sign-in");
  }

  return (
    <AdminShell
      activeHref="/admin/settings"
      user={{ firstName: profile.firstName }}
    >
      <div className="max-w-4xl">
        <header>
          <p className="text-sm font-medium text-muted-foreground">Admin</p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
            Admin settings
          </h1>
          <p className="mt-3 max-w-2xl text-muted-foreground">
            Update your administrator profile and change your password. Every
            change is recorded in the audit log.
          </p>
        </header>

        <div className="mt-8 flex flex-col gap-6">
          <AdminProfileForm
            initialFirstName={profile.firstName}
            initialLastName={profile.lastName}
            initialPhone={profile.phone}
            email={profile.email}
          />
          <SecurityPasswordCard endpoint="/api/v1/admin/profile/password" />
        </div>
      </div>
    </AdminShell>
  );
}
