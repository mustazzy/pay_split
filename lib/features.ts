import "server-only";
import { env } from "@/lib/env";

/**
 * Feature switches read at request time so tests and deployments can change
 * them without rebuilding. UI and API surfaces must both consult these helpers
 * before presenting or accepting a capability.
 */
export function isWalletToSalaryEnabled(): boolean {
  return env.WALLET_TO_SALARY_ENABLED;
}
