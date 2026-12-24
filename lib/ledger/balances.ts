import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import { ledgerExecutor, type LedgerTx } from "./db";
import { LedgerError } from "./errors";
import type {
  LedgerAccountRow,
  LedgerAccountType,
  LedgerNormalBalance,
} from "./types";

export interface AccountBalance {
  accountId: string;
  code: string;
  name: string;
  currency: string;
  type: LedgerAccountType;
  normalBalance: LedgerNormalBalance;
  postedBalanceMinor: number;
  pendingHoldMinor: number;
  availableBalanceMinor: number;
}

async function requireAccount(
  accountId: string,
  tx?: LedgerTx,
): Promise<LedgerAccountRow> {
  const [account] = await ledgerExecutor(tx)
    .select()
    .from(schema.ledgerAccounts)
    .where(eq(schema.ledgerAccounts.id, accountId))
    .limit(1);
  if (!account) {
    throw new LedgerError("ACCOUNT_NOT_FOUND", "Ledger account not found.", 404);
  }
  return account;
}

async function computePostedBalance(
  account: LedgerAccountRow,
  tx?: LedgerTx,
): Promise<number> {
  const executor = ledgerExecutor(tx);
  const [row] = await executor
    .select({
      debit: sql<string>`coalesce(sum(case when ${schema.ledgerEntries.direction} = 'debit' then ${schema.ledgerEntries.amountMinor} else 0 end), 0)::text`,
      credit: sql<string>`coalesce(sum(case when ${schema.ledgerEntries.direction} = 'credit' then ${schema.ledgerEntries.amountMinor} else 0 end), 0)::text`,
    })
    .from(schema.ledgerEntries)
    .innerJoin(
      schema.ledgerTransactions,
      eq(schema.ledgerEntries.transactionId, schema.ledgerTransactions.id),
    )
    .where(
      and(
        eq(schema.ledgerEntries.accountId, account.id),
        inArray(schema.ledgerTransactions.status, ["succeeded", "reversed"]),
      ),
    );

  const debit = Number(row?.debit ?? "0");
  const credit = Number(row?.credit ?? "0");
  return account.normalBalance === "debit" ? debit - credit : credit - debit;
}

async function computePendingHold(
  account: LedgerAccountRow,
  tx?: LedgerTx,
): Promise<number> {
  const executor = ledgerExecutor(tx);
  const rows = await executor
    .select({
      transactionId: schema.ledgerEntries.transactionId,
      debit: sql<string>`sum(case when ${schema.ledgerEntries.direction} = 'debit' then ${schema.ledgerEntries.amountMinor} else 0 end)::text`,
      credit: sql<string>`sum(case when ${schema.ledgerEntries.direction} = 'credit' then ${schema.ledgerEntries.amountMinor} else 0 end)::text`,
    })
    .from(schema.ledgerEntries)
    .innerJoin(
      schema.ledgerTransactions,
      eq(schema.ledgerEntries.transactionId, schema.ledgerTransactions.id),
    )
    .where(
      and(
        eq(schema.ledgerEntries.accountId, account.id),
        inArray(schema.ledgerTransactions.status, ["pending", "processing"]),
      ),
    )
    .groupBy(schema.ledgerEntries.transactionId);

  let hold = 0;
  for (const row of rows) {
    const debit = Number(row.debit);
    const credit = Number(row.credit);
    // Only outgoing funds are held. Pending incoming credits are not
    // available until the transaction succeeds.
    const netHold =
      account.normalBalance === "credit" ? debit - credit : credit - debit;
    if (netHold > 0) hold += netHold;
  }
  return hold;
}

export async function getPostedBalance(
  accountId: string,
  tx?: LedgerTx,
): Promise<number> {
  const account = await requireAccount(accountId, tx);
  return computePostedBalance(account, tx);
}

export async function getPendingHold(
  accountId: string,
  tx?: LedgerTx,
): Promise<number> {
  const account = await requireAccount(accountId, tx);
  return computePendingHold(account, tx);
}

export async function getAvailableBalance(
  accountId: string,
  tx?: LedgerTx,
): Promise<number> {
  const account = await requireAccount(accountId, tx);
  const posted = await computePostedBalance(account, tx);
  const hold = await computePendingHold(account, tx);
  return posted - hold;
}

export async function getAccountBalance(
  accountId: string,
  tx?: LedgerTx,
): Promise<AccountBalance> {
  const account = await requireAccount(accountId, tx);
  const posted = await computePostedBalance(account, tx);
  const hold = await computePendingHold(account, tx);
  return {
    accountId: account.id,
    code: account.code,
    name: account.name,
    currency: account.currency,
    type: account.type,
    normalBalance: account.normalBalance,
    postedBalanceMinor: posted,
    pendingHoldMinor: hold,
    availableBalanceMinor: posted - hold,
  };
}
