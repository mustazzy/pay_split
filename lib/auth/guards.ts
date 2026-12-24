import "server-only";
import { auth, type AuthSession } from "@/lib/auth";

export class AuthzError extends Error {
  constructor(
    public readonly status: 401 | 403 | 404,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AuthzError";
  }
}

export async function getSessionFromRequest(
  request: Request,
): Promise<AuthSession | null> {
  return auth.api.getSession({ headers: request.headers });
}

export async function requireUser(request: Request): Promise<AuthSession> {
  const session = await getSessionFromRequest(request);
  if (!session) {
    throw new AuthzError(401, "UNAUTHORIZED", "Sign in to continue.");
  }
  return session;
}

export async function requireAdmin(request: Request): Promise<AuthSession> {
  const session = await requireUser(request);
  if (session.user.role !== "admin") {
    throw new AuthzError(403, "FORBIDDEN", "Admin access required.");
  }
  return session;
}
