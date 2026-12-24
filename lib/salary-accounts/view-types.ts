export type SalaryAccountStatus =
  | "pending"
  | "active"
  | "failed"
  | "deallocated";

/**
 * Client-safe salary account view. Only the owning user receives this shape;
 * the full account number is shown because the user must copy/share it with
 * their employer. Provider references and provider ids stay server-side.
 */
export interface SalaryAccountView {
  id: string;
  status: SalaryAccountStatus;
  statusLabel: string;
  currency: string;
  bankCode: string | null;
  bankName: string | null;
  accountNumber: string | null;
  accountName: string | null;
  failureReason: string | null;
  failureMessage: string | null;
  canRetry: boolean;
  provisionedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
