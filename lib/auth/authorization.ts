import "server-only";
import type { AuthSession } from "@/lib/auth";
import {
  requireEligibleFinancialUser,
  type FinancialEligibility,
} from "@/lib/kyc/eligibility";
import { AuthzError, requireUser } from "./guards";

export interface FinancialSessionGuardResult {
  session: AuthSession;
  eligibility: FinancialEligibility & { eligible: true };
}

export function ownsResource(ownerId: string, userId: string): boolean {
  return ownerId === userId;
}

/**
 * Assert that a loaded row belongs to the authenticated user. Mismatches and
 * missing rows both return 404 so another user's resource id cannot be probed.
 */
export function assertResourceOwnership(
  ownerId: string | null | undefined,
  userId: string,
  notFoundMessage = "Resource not found.",
): void {
  if (!ownerId || ownerId !== userId) {
    throw new AuthzError(404, "NOT_FOUND", notFoundMessage);
  }
}

/**
 * Reusable ownership guard: run a user-scoped lookup, then double-check that
 * the returned row belongs to the session user. Use `loader` with a query
 * filtered by the same user id so cross-user reads are impossible even before
 * this check.
 */
export async function requireOwnedResource<T extends { userId: string }>(
  loader: () => Promise<T | null | undefined>,
  userId: string,
  notFoundMessage = "Resource not found.",
): Promise<T> {
  const row = await loader();
  if (!row) {
    throw new AuthzError(404, "NOT_FOUND", notFoundMessage);
  }
  assertResourceOwnership(row.userId, userId, notFoundMessage);
  return row;
}

/**
 * Combined guard for restricted financial mutations: authenticates the
 * session and requires an approved KYC status before allowing the action.
 */
export async function requireFinancialSession(
  request: Request,
): Promise<FinancialSessionGuardResult> {
  const session = await requireUser(request);
  const eligibility = await requireEligibleFinancialUser(session.user.id);
  return { session, eligibility };
}

/**
 * Guard for an already-authenticated user performing a restricted action.
 * Kept separate so service layers can enforce the same KYC gate.
 */
export async function requireFinancialUser(
  userId: string,
): Promise<FinancialEligibility & { eligible: true }> {
  return requireEligibleFinancialUser(userId);
}

export interface OwnedFinancialResourceGuardResult<T> {
  session: AuthSession;
  eligibility: FinancialEligibility & { eligible: true };
  resource: T;
}

/**
 * Full guard for restricted actions on a user-owned resource: requires an
 * authenticated session, checks KYC/financial eligibility, and loads the
 * resource through a session-user-scoped query before asserting ownership.
 */
export async function requireOwnedFinancialResource<
  T extends { userId: string },
>(
  request: Request,
  loader: (userId: string) => Promise<T | null | undefined>,
  notFoundMessage = "Resource not found.",
): Promise<OwnedFinancialResourceGuardResult<T>> {
  const { session, eligibility } = await requireFinancialSession(request);
  const resource = await requireOwnedResource(
    () => loader(session.user.id),
    session.user.id,
    notFoundMessage,
  );
  return { session, eligibility, resource };
}
