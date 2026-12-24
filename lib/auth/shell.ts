import type { AuthSession } from "@/lib/auth";

export interface AppShellUser {
  firstName: string;
}

export function getAppShellUser(session: AuthSession): AppShellUser {
  const user = session.user as {
    firstName?: string | null;
    name?: string | null;
  };
  const firstName = user.firstName?.trim();
  const fallback = user.name?.trim().split(/\s+/)[0];

  return { firstName: firstName || fallback || "there" };
}
