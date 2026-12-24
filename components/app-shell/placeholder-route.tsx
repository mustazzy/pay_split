import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { SectionPlaceholder } from "@/components/app-shell/section-placeholder";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";

export async function PlaceholderRoute({
  activeHref,
  title,
  description,
  icon,
}: {
  activeHref: string;
  title: string;
  description: string;
  icon: React.ReactNode;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect(`/sign-in?next=${encodeURIComponent(activeHref)}`);
  }

  return (
    <AppShell activeHref={activeHref} user={getAppShellUser(session)}>
      <SectionPlaceholder title={title} description={description} icon={icon} />
    </AppShell>
  );
}
