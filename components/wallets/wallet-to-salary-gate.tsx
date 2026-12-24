import type { ReactNode } from "react";
import { isWalletToSalaryEnabled } from "@/lib/features";

/**
 * Hide wallet-to-salary actions entirely when the capability is disabled.
 * Wallet pages wrap the move flow in this gate so the option is never shown
 * as available unless the deployment enables it.
 */
export function WalletToSalaryGate({ children }: { children: ReactNode }) {
  if (!isWalletToSalaryEnabled()) return null;
  return <>{children}</>;
}
