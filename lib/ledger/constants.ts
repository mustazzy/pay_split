import type { LedgerAccountType, LedgerNormalBalance } from "./types";

export interface PlatformLedgerAccountDefinition {
  code: string;
  name: string;
  type: LedgerAccountType;
  normalBalance: LedgerNormalBalance;
}

/**
 * Platform-level ledger accounts. `platform_cash` is the provider clearing
 * account (cash held at HePaid); `beneficiary_payout` is the clearing liability
 * for transfers in flight to beneficiaries.
 */
export const PLATFORM_LEDGER_ACCOUNTS = [
  {
    code: "platform_cash",
    name: "Platform cash (HePaid)",
    type: "asset",
    normalBalance: "debit",
  },
  {
    code: "beneficiary_payout",
    name: "Beneficiary payout clearing",
    type: "liability",
    normalBalance: "credit",
  },
  {
    code: "platform_fees",
    name: "Platform fees",
    type: "income",
    normalBalance: "credit",
  },
  {
    code: "fee_expense",
    name: "Provider fee expense",
    type: "expense",
    normalBalance: "debit",
  },
  {
    code: "rounding_residual",
    name: "Rounding residual",
    type: "equity",
    normalBalance: "credit",
  },
] as const satisfies readonly PlatformLedgerAccountDefinition[];

export type PlatformLedgerAccountCode =
  (typeof PLATFORM_LEDGER_ACCOUNTS)[number]["code"];

export function userSalaryAccountCode(userId: string): string {
  return `user_salary:${userId}`;
}

export function userWalletAccountCode(walletId: string): string {
  return `user_wallet:${walletId}`;
}
