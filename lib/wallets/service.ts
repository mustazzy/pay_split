import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {
  ensureWalletAccount,
  getLedgerAccountByCode,
} from "@/lib/ledger/accounts";
import { getAccountBalance } from "@/lib/ledger/balances";
import { userWalletAccountCode } from "@/lib/ledger/constants";
import { ledgerExecutor, type LedgerTx } from "@/lib/ledger/db";
import { writeAuditLog } from "@/lib/security/audit";
import { WalletError } from "./errors";
import type {
  CreateWalletInput,
  UpdateWalletInput,
} from "./validation";
import type {
  WalletActivityView,
  WalletBalanceView,
  WalletDetailView,
  WalletLinkedRuleView,
  WalletSummaryView,
  WalletTargetProgressView,
} from "./view-types";

export type {
  WalletActivityView,
  WalletBalanceView,
  WalletDetailView,
  WalletLinkedRuleView,
  WalletSummaryView,
  WalletTargetProgressView,
} from "./view-types";

type WalletRow = typeof schema.wallets.$inferSelect;
type SplitRuleRow = typeof schema.splitRules.$inferSelect;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_ACTIVITY_LIMIT = 20;
const MAX_ACTIVITY_LIMIT = 100;

export interface CreateWalletServiceInput extends CreateWalletInput {
  userId: string;
}

export interface UpdateWalletServiceInput extends UpdateWalletInput {
  userId: string;
  walletId: string;
}

export interface DeletedWalletView {
  id: string;
  deletedAt: string;
}

function assertUserId(userId: string): void {
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new WalletError(400, "VALIDATION_ERROR", "A user id is required.");
  }
}

function assertWalletId(walletId: string): void {
  if (typeof walletId !== "string" || !UUID_RE.test(walletId)) {
    throw new WalletError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { walletId: "Enter a valid wallet id." },
    );
  }
}

function normalizeDescription(
  value: string | null | undefined,
): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function zeroBalance(currency: string): WalletBalanceView {
  return {
    currency,
    postedBalanceMinor: 0,
    pendingHoldMinor: 0,
    availableBalanceMinor: 0,
  };
}

function buildTargetProgress(
  targetAmountMinor: number | null,
  currentAmountMinor: number,
): WalletTargetProgressView | null {
  if (targetAmountMinor === null) return null;
  const current = Math.max(0, currentAmountMinor);
  const remaining = Math.max(0, targetAmountMinor - current);
  const percent = Math.min(
    100,
    Math.round((current / targetAmountMinor) * 10000) / 100,
  );
  return {
    targetAmountMinor,
    currentAmountMinor: current,
    remainingAmountMinor: remaining,
    percentComplete: percent,
  };
}

function toLinkedRuleView(rule: SplitRuleRow): WalletLinkedRuleView {
  return {
    id: rule.id,
    name: rule.name,
    method: rule.method,
    value: rule.value,
    priority: rule.priority,
    status: rule.status,
    activatedAt: rule.activatedAt?.toISOString() ?? null,
    createdAt: rule.createdAt.toISOString(),
    updatedAt: rule.updatedAt.toISOString(),
  };
}

function toSummaryView(
  wallet: WalletRow,
  balance: WalletBalanceView,
  linkedRule: SplitRuleRow | null,
): WalletSummaryView {
  return {
    id: wallet.id,
    name: wallet.name,
    category: wallet.category,
    targetAmountMinor: wallet.targetAmountMinor ?? null,
    description: wallet.description,
    currency: wallet.currency,
    balance,
    targetProgress: buildTargetProgress(
      wallet.targetAmountMinor ?? null,
      balance.postedBalanceMinor,
    ),
    linkedRule: linkedRule ? toLinkedRuleView(linkedRule) : null,
    createdAt: wallet.createdAt.toISOString(),
    updatedAt: wallet.updatedAt.toISOString(),
  };
}

async function readLinkedRule(
  userId: string,
  walletId: string,
  tx?: LedgerTx,
): Promise<SplitRuleRow | null> {
  const [rule] = await ledgerExecutor(tx)
    .select()
    .from(schema.splitRules)
    .where(
      and(
        eq(schema.splitRules.userId, userId),
        eq(schema.splitRules.walletId, walletId),
        isNull(schema.splitRules.deletedAt),
      ),
    )
    .limit(1);
  return rule ?? null;
}

interface WalletLedgerTotals {
  totalAllocatedMinor: number;
  totalMovedBackMinor: number;
  pendingTransactionCount: number;
}

async function readWalletTotals(
  accountId: string,
  tx?: LedgerTx,
): Promise<WalletLedgerTotals> {
  const original = alias(schema.ledgerTransactions, "original_transaction");
  const entries = schema.ledgerEntries;
  const transactions = schema.ledgerTransactions;

  const [row] = await ledgerExecutor(tx)
    .select({
      allocated: sql<string>`coalesce(sum(case
        when ${transactions.status} in ('succeeded', 'reversed')
          and ${transactions.type} = 'wallet_allocation'
          then case when ${entries.direction} = 'credit' then ${entries.amountMinor} else -${entries.amountMinor} end
        when ${transactions.status} in ('succeeded', 'reversed')
          and ${transactions.type} = 'reversal'
          and ${original.type} = 'wallet_allocation'
          then case when ${entries.direction} = 'credit' then ${entries.amountMinor} else -${entries.amountMinor} end
        else 0 end), 0)::text`,
      movedBack: sql<string>`coalesce(sum(case
        when ${transactions.status} in ('succeeded', 'reversed')
          and ${transactions.type} = 'wallet_to_salary'
          then case when ${entries.direction} = 'debit' then ${entries.amountMinor} else -${entries.amountMinor} end
        when ${transactions.status} in ('succeeded', 'reversed')
          and ${transactions.type} = 'reversal'
          and ${original.type} = 'wallet_to_salary'
          then case when ${entries.direction} = 'debit' then ${entries.amountMinor} else -${entries.amountMinor} end
        else 0 end), 0)::text`,
      pendingCount: sql<string>`count(distinct case
        when ${transactions.status} in ('pending', 'processing')
        then ${transactions.id} end)::text`,
    })
    .from(entries)
    .innerJoin(transactions, eq(entries.transactionId, transactions.id))
    .leftJoin(
      original,
      eq(transactions.reversesTransactionId, original.id),
    )
    .where(eq(entries.accountId, accountId));

  return {
    totalAllocatedMinor: Math.max(0, Number(row?.allocated ?? "0")),
    totalMovedBackMinor: Math.max(0, Number(row?.movedBack ?? "0")),
    pendingTransactionCount: Number(row?.pendingCount ?? "0"),
  };
}

async function readWalletActivity(
  accountId: string,
  limit: number,
  tx?: LedgerTx,
): Promise<WalletActivityView[]> {
  const rows = await ledgerExecutor(tx)
    .select({
      entryId: schema.ledgerEntries.id,
      direction: schema.ledgerEntries.direction,
      entryAmountMinor: schema.ledgerEntries.amountMinor,
      transactionId: schema.ledgerTransactions.id,
      reference: schema.ledgerTransactions.reference,
      type: schema.ledgerTransactions.type,
      status: schema.ledgerTransactions.status,
      currency: schema.ledgerTransactions.currency,
      description: schema.ledgerTransactions.description,
      createdAt: schema.ledgerTransactions.createdAt,
      postedAt: schema.ledgerTransactions.postedAt,
    })
    .from(schema.ledgerEntries)
    .innerJoin(
      schema.ledgerTransactions,
      eq(schema.ledgerEntries.transactionId, schema.ledgerTransactions.id),
    )
    .where(eq(schema.ledgerEntries.accountId, accountId))
    .orderBy(
      desc(schema.ledgerTransactions.createdAt),
      desc(schema.ledgerEntries.id),
    )
    .limit(limit * 3);

  const seen = new Set<string>();
  const activity: WalletActivityView[] = [];
  for (const row of rows) {
    if (seen.has(row.transactionId)) continue;
    seen.add(row.transactionId);
    activity.push({
      transactionId: row.transactionId,
      reference: row.reference,
      type: row.type,
      status: row.status,
      direction: row.direction,
      amountMinor: row.entryAmountMinor,
      currency: row.currency,
      description: row.description,
      createdAt: row.createdAt.toISOString(),
      postedAt: row.postedAt?.toISOString() ?? null,
    });
    if (activity.length >= limit) break;
  }
  return activity;
}

function normalizeActivityLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_ACTIVITY_LIMIT;
  }
  const floored = Math.floor(limit);
  if (floored < 1) return 1;
  if (floored > MAX_ACTIVITY_LIMIT) return MAX_ACTIVITY_LIMIT;
  return floored;
}

/**
 * Create a Wallet owned by the authenticated user. The Wallet starts with a
 * zero ledger balance and gets its own `user_wallet:{walletId}` ledger account
 * immediately so it is ready to receive split allocations.
 */
export async function createWallet(
  input: CreateWalletServiceInput,
): Promise<WalletDetailView> {
  assertUserId(input.userId);
  const db = getDb();

  const created = await db.transaction(async (tx) => {
    const now = new Date();
    const [wallet] = await tx
      .insert(schema.wallets)
      .values({
        userId: input.userId,
        name: input.name.trim(),
        category: input.category,
        targetAmountMinor: input.targetAmountMinor ?? null,
        description: normalizeDescription(input.description),
        currency: "NGN",
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await ensureWalletAccount(wallet.id, tx);
    await writeAuditLog(tx, {
      actorType: "user",
      actorId: input.userId,
      action: "wallet.created",
      entityType: "wallet",
      entityId: wallet.id,
      metadata: {
        category: wallet.category,
        targetAmountMinor: wallet.targetAmountMinor,
      },
    });
    return wallet;
  });

  return getWalletDetail(input.userId, created.id);
}

/**
 * List the user's active Wallets with live ledger balances, target progress
 * and any linked split rule. Soft-deleted Wallets are excluded.
 */
export async function listWallets(
  userId: string,
): Promise<WalletSummaryView[]> {
  assertUserId(userId);
  const db = getDb();

  const rows = await db
    .select()
    .from(schema.wallets)
    .where(
      and(eq(schema.wallets.userId, userId), isNull(schema.wallets.deletedAt)),
    )
    .orderBy(desc(schema.wallets.createdAt), desc(schema.wallets.id));
  if (rows.length === 0) return [];

  const walletIds = rows.map((wallet) => wallet.id);
  const rules = await db
    .select()
    .from(schema.splitRules)
    .where(
      and(
        eq(schema.splitRules.userId, userId),
        inArray(schema.splitRules.walletId, walletIds),
        isNull(schema.splitRules.deletedAt),
      ),
    );
  const ruleByWalletId = new Map<string, SplitRuleRow>();
  for (const rule of rules) {
    if (rule.walletId) ruleByWalletId.set(rule.walletId, rule);
  }

  const accounts = await db
    .select()
    .from(schema.ledgerAccounts)
    .where(
      inArray(
        schema.ledgerAccounts.code,
        walletIds.map((walletId) => userWalletAccountCode(walletId)),
      ),
    );
  const accountByCode = new Map(
    accounts.map((account) => [account.code, account]),
  );

  return Promise.all(
    rows.map(async (wallet) => {
      const account = accountByCode.get(userWalletAccountCode(wallet.id));
      let balance = zeroBalance(wallet.currency);
      if (account) {
        const live = await getAccountBalance(account.id);
        balance = {
          currency: live.currency,
          postedBalanceMinor: live.postedBalanceMinor,
          pendingHoldMinor: live.pendingHoldMinor,
          availableBalanceMinor: live.availableBalanceMinor,
        };
      }
      return toSummaryView(
        wallet,
        balance,
        ruleByWalletId.get(wallet.id) ?? null,
      );
    }),
  );
}

/**
 * Wallet detail: name/category/target, live balance, lifetime allocated and
 * moved-back totals, linked split rule, and recent ledger activity.
 */
export async function getWalletDetail(
  userId: string,
  walletId: string,
  options: { activityLimit?: number } = {},
): Promise<WalletDetailView> {
  assertUserId(userId);
  assertWalletId(walletId);
  const db = getDb();

  const [wallet] = await db
    .select()
    .from(schema.wallets)
    .where(
      and(
        eq(schema.wallets.id, walletId),
        eq(schema.wallets.userId, userId),
        isNull(schema.wallets.deletedAt),
      ),
    )
    .limit(1);
  if (!wallet) {
    throw new WalletError(404, "WALLET_NOT_FOUND", "Wallet not found.");
  }

  const account = await getLedgerAccountByCode(userWalletAccountCode(walletId));
  let balance = zeroBalance(wallet.currency);
  let totals: WalletLedgerTotals = {
    totalAllocatedMinor: 0,
    totalMovedBackMinor: 0,
    pendingTransactionCount: 0,
  };
  let activity: WalletActivityView[] = [];

  if (account) {
    const live = await getAccountBalance(account.id);
    balance = {
      currency: live.currency,
      postedBalanceMinor: live.postedBalanceMinor,
      pendingHoldMinor: live.pendingHoldMinor,
      availableBalanceMinor: live.availableBalanceMinor,
    };
    totals = await readWalletTotals(account.id);
    activity = await readWalletActivity(
      account.id,
      normalizeActivityLimit(options.activityLimit),
    );
  }

  const linkedRule = await readLinkedRule(userId, walletId);
  return {
    ...toSummaryView(wallet, balance, linkedRule),
    ...totals,
    activity,
  };
}

/**
 * Edit supported Wallet details (name, category, target, description). The
 * balance and currency are derived from the ledger and are never editable.
 */
export async function updateWallet(
  input: UpdateWalletServiceInput,
): Promise<WalletDetailView> {
  assertUserId(input.userId);
  assertWalletId(input.walletId);
  const db = getDb();

  await db.transaction(async (tx) => {
    const [wallet] = await tx
      .select()
      .from(schema.wallets)
      .where(
        and(
          eq(schema.wallets.id, input.walletId),
          eq(schema.wallets.userId, input.userId),
          isNull(schema.wallets.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!wallet) {
      throw new WalletError(404, "WALLET_NOT_FOUND", "Wallet not found.");
    }

    const updates: Partial<typeof schema.wallets.$inferInsert> = {};
    if (input.name !== undefined) updates.name = input.name.trim();
    if (input.category !== undefined) updates.category = input.category;
    if (input.targetAmountMinor !== undefined) {
      updates.targetAmountMinor = input.targetAmountMinor;
    }
    if (input.description !== undefined) {
      updates.description = normalizeDescription(input.description);
    }
    if (Object.keys(updates).length === 0) {
      throw new WalletError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        { form: "Provide at least one field to update." },
      );
    }

    const now = new Date();
    await tx
      .update(schema.wallets)
      .set({ ...updates, updatedAt: now })
      .where(eq(schema.wallets.id, wallet.id));
    await writeAuditLog(tx, {
      actorType: "user",
      actorId: input.userId,
      action: "wallet.updated",
      entityType: "wallet",
      entityId: wallet.id,
      metadata: {
        changedFields: Object.keys(updates),
        category: updates.category ?? wallet.category,
        targetAmountMinor:
          updates.targetAmountMinor === undefined
            ? wallet.targetAmountMinor
            : updates.targetAmountMinor,
      },
    });
  });

  return getWalletDetail(input.userId, input.walletId);
}

/**
 * Soft-delete a Wallet. Refuses when it still has funds, pending ledger
 * transactions, or a live split rule so history and rules are never silently
 * redirected or lost.
 */
export async function deleteWallet(
  userId: string,
  walletId: string,
): Promise<DeletedWalletView> {
  assertUserId(userId);
  assertWalletId(walletId);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [wallet] = await tx
      .select()
      .from(schema.wallets)
      .where(
        and(
          eq(schema.wallets.id, walletId),
          eq(schema.wallets.userId, userId),
          isNull(schema.wallets.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!wallet) {
      throw new WalletError(404, "WALLET_NOT_FOUND", "Wallet not found.");
    }

    const linkedRule = await readLinkedRule(userId, walletId, tx);
    if (linkedRule) {
      throw new WalletError(
        409,
        "WALLET_HAS_LINKED_RULE",
        "Delete or reconfigure the linked split rule before deleting this wallet.",
        { ruleId: "This wallet still has a linked split rule." },
      );
    }

    const account = await getLedgerAccountByCode(
      userWalletAccountCode(walletId),
      tx,
    );
    if (account) {
      await tx
        .select({ id: schema.ledgerAccounts.id })
        .from(schema.ledgerAccounts)
        .where(eq(schema.ledgerAccounts.id, account.id))
        .for("update");

      const balance = await getAccountBalance(account.id, tx);
      if (balance.postedBalanceMinor !== 0 || balance.pendingHoldMinor !== 0) {
        throw new WalletError(
          409,
          "WALLET_HAS_BALANCE",
          "Move the wallet's balance back to your salary account before deleting it.",
          { balance: "This wallet still holds funds." },
        );
      }

      const totals = await readWalletTotals(account.id, tx);
      if (totals.pendingTransactionCount > 0) {
        throw new WalletError(
          409,
          "WALLET_HAS_PENDING_TRANSACTIONS",
          "Wait for pending wallet transactions to finish before deleting this wallet.",
        );
      }
    }

    const now = new Date();
    const [deleted] = await tx
      .update(schema.wallets)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(schema.wallets.id, wallet.id))
      .returning();

    await writeAuditLog(tx, {
      actorType: "user",
      actorId: userId,
      action: "wallet.deleted",
      entityType: "wallet",
      entityId: wallet.id,
      metadata: { name: wallet.name, category: wallet.category },
    });

    return {
      id: deleted.id,
      deletedAt: (deleted.deletedAt ?? now).toISOString(),
    };
  });
}
