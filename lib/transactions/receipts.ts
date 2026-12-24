import "server-only";
import type { Database } from "@/lib/db";
import { TransactionError } from "./errors";
import { getTransactionDetail } from "./service";
import type { TransactionReceiptView } from "./view-types";

/**
 * Build receipt data from the authoritative ledger-backed transaction detail.
 * Only completed transactions of supported movement types can have receipts.
 */
export async function getTransactionReceipt(
  userId: string,
  transactionId: string,
  dbOverride?: Database,
): Promise<TransactionReceiptView> {
  const transaction = await getTransactionDetail(userId, transactionId, dbOverride);
  if (!transaction.receiptAvailable) {
    throw new TransactionError(
      409,
      "RECEIPT_UNAVAILABLE",
      "A receipt is only available for completed transactions of this type.",
    );
  }
  return {
    receiptNumber: transaction.reference,
    generatedAt: new Date().toISOString(),
    transaction,
  };
}
