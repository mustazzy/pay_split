import "server-only";
import { getDb, type Database } from "@/lib/db";

export type LedgerTx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type LedgerExecutor = Pick<
  Database,
  "select" | "insert" | "update" | "execute"
>;

/**
 * Return the supplied transaction client when composing inside a larger DB
 * transaction, otherwise the app's shared client.
 */
export function ledgerExecutor(tx?: LedgerTx): LedgerExecutor {
  return (tx ?? getDb()) as unknown as LedgerExecutor;
}

export function withLedgerTransaction<T>(
  fn: (tx: LedgerTx) => Promise<T>,
  tx?: LedgerTx,
): Promise<T> {
  if (tx) return fn(tx);
  return getDb().transaction(fn);
}
