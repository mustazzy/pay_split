export type LedgerErrorCode =
  | "INVALID_INPUT"
  | "INVALID_REFERENCE"
  | "INVALID_TRANSACTION_TYPE"
  | "INVALID_STATUS"
  | "INVALID_AMOUNT"
  | "INVALID_ENTRY"
  | "INVALID_METADATA"
  | "MIN_ENTRIES"
  | "UNBALANCED_TRANSACTION"
  | "ACCOUNT_NOT_FOUND"
  | "ACCOUNT_MISMATCH"
  | "CURRENCY_MISMATCH"
  | "USER_NOT_FOUND"
  | "IDEMPOTENCY_CONFLICT"
  | "TRANSACTION_NOT_FOUND"
  | "TRANSACTION_NOT_REVERSIBLE"
  | "ALREADY_REVERSED"
  | "INVALID_TRANSITION";

export class LedgerError extends Error {
  constructor(
    public readonly code: LedgerErrorCode,
    message: string,
    public readonly status: number = 400,
  ) {
    super(message);
    this.name = "LedgerError";
  }
}
