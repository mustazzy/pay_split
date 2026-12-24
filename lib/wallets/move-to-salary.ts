import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { isWalletToSalaryEnabled } from "@/lib/features";
import { requireEligibleFinancialUser } from "@/lib/kyc/eligibility";
import {
  ensureUserSalaryAccount,
  getLedgerAccountByCode,
} from "@/lib/ledger/accounts";
import { getAccountBalance } from "@/lib/ledger/balances";
import {
  userSalaryAccountCode,
  userWalletAccountCode,
} from "@/lib/ledger/constants";
import { LedgerError } from "@/lib/ledger/errors";
import { postLedgerTransaction } from "@/lib/ledger/posting";
import type {
  LedgerTransactionRow,
  LedgerTransactionStatus,
} from "@/lib/ledger/types";
import { writeAuditLog } from "@/lib/security/audit";
import { WalletError } from "./errors";

type WalletToSalaryTx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;
const MOVEMENT_DESCRIPTION = "Moved wallet funds to salary account";

export interface WalletToSalaryMovementView {
  id: string;
  reference: string;
  type: "wallet_to_salary";
  status: LedgerTransactionStatus;
  amountMinor: number;
  currency: string;
  walletId: string;
  description: string | null;
  createdAt: string;
  postedAt: string | null;
  completedAt: string | null;
}

export interface WalletBalanceView {
  walletId: string;
  currency: string;
  postedBalanceMinor: number;
  pendingHoldMinor: number;
  availableBalanceMinor: number;
}

export interface SalaryBalanceView {
  currency: string;
  postedBalanceMinor: number;
  pendingHoldMinor: number;
  availableBalanceMinor: number;
}

export interface MoveWalletToSalaryResult {
  created: boolean;
  movement: WalletToSalaryMovementView;
  walletBalance: WalletBalanceView;
  salaryBalance: SalaryBalanceView;
}

export interface MoveWalletToSalaryInput {
  userId: string;
  walletId: string;
  amountMinor: number;
  idempotencyKey: string | null | undefined;
}

export interface MoveWalletToSalaryOptions {
  db?: Database;
  /** Override the env feature flag in tests. */
  enabled?: boolean;
}

function normalizeIdempotencyKey(
  value: string | null | undefined,
): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new WalletError(
      400,
      "IDEMPOTENCY_KEY_REQUIRED",
      "An Idempotency-Key header is required.",
      { idempotencyKey: "Provide a unique Idempotency-Key header." },
    );
  }
  const key = value.trim();
  if (
    key.length > MAX_IDEMPOTENCY_KEY_LENGTH ||
    /[\s\u0000-\u001f\u007f]/.test(key)
  ) {
    throw new WalletError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      {
        idempotencyKey:
          "Use 1-200 characters without spaces or control characters.",
      },
    );
  }
  return key;
}

function assertInput(input: MoveWalletToSalaryInput): void {
  if (typeof input.userId !== "string" || input.userId.trim().length === 0) {
    throw new WalletError(400, "VALIDATION_ERROR", "A user id is required.");
  }
  if (typeof input.walletId !== "string" || !UUID_RE.test(input.walletId)) {
    throw new WalletError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { walletId: "Enter a valid wallet id." },
    );
  }
  if (
    typeof input.amountMinor !== "number" ||
    !Number.isSafeInteger(input.amountMinor) ||
    input.amountMinor <= 0
  ) {
    throw new WalletError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { amountMinor: "Enter an amount greater than zero in minor units." },
    );
  }
}

function walletIdFromMetadata(
  metadata: Record<string, unknown> | null,
): string | null {
  const value = metadata?.walletId;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function toMovementView(
  row: LedgerTransactionRow,
): WalletToSalaryMovementView {
  return {
    id: row.id,
    reference: row.reference,
    type: "wallet_to_salary",
    status: row.status,
    amountMinor: row.amountMinor,
    currency: row.currency,
    walletId: walletIdFromMetadata(row.metadata) ?? "",
    description: row.description,
    createdAt: row.createdAt.toISOString(),
    postedAt: row.postedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

async function findExistingMovement(
  tx: WalletToSalaryTx,
  idempotencyKey: string,
): Promise<LedgerTransactionRow | null> {
  const [existing] = await tx
    .select()
    .from(schema.ledgerTransactions)
    .where(
      and(
        eq(schema.ledgerTransactions.type, "wallet_to_salary"),
        eq(schema.ledgerTransactions.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);
  return existing ?? null;
}

function assertExistingMatches(
  existing: LedgerTransactionRow,
  input: MoveWalletToSalaryInput,
): void {
  const sameRequest =
    existing.userId === input.userId &&
    existing.amountMinor === input.amountMinor &&
    walletIdFromMetadata(existing.metadata) === input.walletId;
  if (!sameRequest) {
    throw new WalletError(
      409,
      "IDEMPOTENCY_CONFLICT",
      "This Idempotency-Key was already used for a different request.",
    );
  }
}

async function readWalletBalance(
  tx: WalletToSalaryTx,
  walletId: string,
  fallbackCurrency: string,
): Promise<WalletBalanceView> {
  const account = await getLedgerAccountByCode(
    userWalletAccountCode(walletId),
    tx,
  );
  if (!account) {
    return {
      walletId,
      currency: fallbackCurrency,
      postedBalanceMinor: 0,
      pendingHoldMinor: 0,
      availableBalanceMinor: 0,
    };
  }
  const balance = await getAccountBalance(account.id, tx);
  return {
    walletId,
    currency: balance.currency,
    postedBalanceMinor: balance.postedBalanceMinor,
    pendingHoldMinor: balance.pendingHoldMinor,
    availableBalanceMinor: balance.availableBalanceMinor,
  };
}

async function readSalaryBalance(
  tx: WalletToSalaryTx,
  userId: string,
  fallbackCurrency: string,
): Promise<SalaryBalanceView> {
  const account = await getLedgerAccountByCode(
    userSalaryAccountCode(userId),
    tx,
  );
  if (!account) {
    return {
      currency: fallbackCurrency,
      postedBalanceMinor: 0,
      pendingHoldMinor: 0,
      availableBalanceMinor: 0,
    };
  }
  const balance = await getAccountBalance(account.id, tx);
  return {
    currency: balance.currency,
    postedBalanceMinor: balance.postedBalanceMinor,
    pendingHoldMinor: balance.pendingHoldMinor,
    availableBalanceMinor: balance.availableBalanceMinor,
  };
}

async function buildResult(
  tx: WalletToSalaryTx,
  transaction: LedgerTransactionRow,
  walletId: string,
  userId: string,
  fallbackCurrency: string,
  created: boolean,
): Promise<MoveWalletToSalaryResult> {
  const walletBalance = await readWalletBalance(tx, walletId, fallbackCurrency);
  const salaryBalance = await readSalaryBalance(
    tx,
    userId,
    fallbackCurrency,
  );
  return {
    created,
    movement: toMovementView(transaction),
    walletBalance,
    salaryBalance,
  };
}

/**
 * Move available funds from one of the user's Wallets back to their salary
 * account. Both accounts live on PaySplit, so this is an internal, immediate
 * `wallet_to_salary` ledger posting — never an external Beneficiary transfer.
 *
 * - Requires approved KYC and the configured wallet-to-salary capability.
 * - Requires a client Idempotency-Key, scoped per user as
 *   `w2s:{userId}:{clientKey}`. Replaying the same key + payload returns the
 *   original movement; reusing it for a different wallet or amount is a 409.
 * - Locks the wallet and ledger accounts, then checks available (posted minus
 *   pending holds) balance so concurrent or pending movements cannot overspend.
 */
export async function moveWalletToSalary(
  input: MoveWalletToSalaryInput,
  options: MoveWalletToSalaryOptions = {},
): Promise<MoveWalletToSalaryResult> {
  const enabled = options.enabled ?? isWalletToSalaryEnabled();
  if (!enabled) {
    throw new WalletError(
      404,
      "WALLET_TO_SALARY_DISABLED",
      "Moving wallet funds to your salary account is currently unavailable.",
    );
  }

  assertInput(input);
  const clientKey = normalizeIdempotencyKey(input.idempotencyKey);
  await requireEligibleFinancialUser(input.userId);

  const db = options.db ?? getDb();
  const scopedKey = `w2s:${input.userId}:${clientKey}`;

  return db.transaction(async (tx) => {
    const existing = await findExistingMovement(tx, scopedKey);
    if (existing) {
      assertExistingMatches(existing, input);
      return buildResult(
        tx,
        existing,
        input.walletId,
        input.userId,
        "NGN",
        false,
      );
    }

    const [wallet] = await tx
      .select()
      .from(schema.wallets)
      .where(
        and(
          eq(schema.wallets.id, input.walletId),
          eq(schema.wallets.userId, input.userId),
        ),
      )
      .limit(1)
      .for("update");
    if (!wallet || wallet.deletedAt) {
      throw new WalletError(404, "NOT_FOUND", "Wallet not found.");
    }

    const walletAccount = await getLedgerAccountByCode(
      userWalletAccountCode(wallet.id),
      tx,
    );
    if (!walletAccount) {
      throw new WalletError(
        409,
        "INSUFFICIENT_FUNDS",
        "There are not enough available funds in this wallet.",
        { amountMinor: "This amount exceeds the wallet's available balance." },
      );
    }

    const salaryAccount = await ensureUserSalaryAccount(input.userId, tx);
    if (
      wallet.currency !== walletAccount.currency ||
      walletAccount.currency !== salaryAccount.currency
    ) {
      throw new WalletError(
        409,
        "CURRENCY_MISMATCH",
        "This wallet's currency cannot be moved to your salary account.",
      );
    }

    // Lock both ledger accounts in a deterministic order so concurrent
    // movements serialize before the available balance is re-checked.
    const lockedAccounts = await tx
      .select()
      .from(schema.ledgerAccounts)
      .where(
        inArray(schema.ledgerAccounts.id, [
          walletAccount.id,
          salaryAccount.id,
        ]),
      )
      .orderBy(schema.ledgerAccounts.id)
      .for("update");
    const lockedWallet = lockedAccounts.find(
      (account) => account.id === walletAccount.id,
    );
    const lockedSalary = lockedAccounts.find(
      (account) => account.id === salaryAccount.id,
    );
    if (!lockedWallet || !lockedSalary) {
      throw new WalletError(
        409,
        "WALLET_MOVEMENT_CONFLICT",
        "The wallet movement could not be completed. Please try again.",
      );
    }

    // A concurrent request with the same key may have committed while we
    // waited for the locks; replay it instead of checking funds again.
    const existingAfterLock = await findExistingMovement(tx, scopedKey);
    if (existingAfterLock) {
      assertExistingMatches(existingAfterLock, input);
      return buildResult(
        tx,
        existingAfterLock,
        input.walletId,
        input.userId,
        wallet.currency,
        false,
      );
    }

    const walletBalanceBefore = await getAccountBalance(lockedWallet.id, tx);
    if (walletBalanceBefore.availableBalanceMinor < input.amountMinor) {
      throw new WalletError(
        409,
        "INSUFFICIENT_FUNDS",
        "There are not enough available funds in this wallet.",
        { amountMinor: "This amount exceeds the wallet's available balance." },
      );
    }

    let posted;
    try {
      posted = await postLedgerTransaction(
        {
          reference: scopedKey,
          idempotencyKey: scopedKey,
          type: "wallet_to_salary",
          status: "succeeded",
          userId: input.userId,
          amountMinor: input.amountMinor,
          currency: lockedWallet.currency,
          description: MOVEMENT_DESCRIPTION,
          metadata: { walletId: wallet.id },
          entries: [
            {
              accountId: lockedWallet.id,
              direction: "debit",
              amountMinor: input.amountMinor,
            },
            {
              accountId: lockedSalary.id,
              direction: "credit",
              amountMinor: input.amountMinor,
            },
          ],
        },
        { tx },
      );
    } catch (error) {
      if (
        error instanceof LedgerError &&
        error.code === "IDEMPOTENCY_CONFLICT"
      ) {
        throw new WalletError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "This Idempotency-Key was already used for a different request.",
        );
      }
      throw error;
    }

    if (!posted.created) {
      assertExistingMatches(posted.transaction, input);
      return buildResult(
        tx,
        posted.transaction,
        input.walletId,
        input.userId,
        wallet.currency,
        false,
      );
    }

    await writeAuditLog(tx, {
      actorType: "user",
      actorId: input.userId,
      action: "wallet_to_salary.completed",
      entityType: "ledger_transaction",
      entityId: posted.transaction.id,
      metadata: {
        walletId: wallet.id,
        amountMinor: posted.transaction.amountMinor,
        currency: posted.transaction.currency,
        reference: posted.transaction.reference,
      },
    });

    return buildResult(
      tx,
      posted.transaction,
      wallet.id,
      input.userId,
      wallet.currency,
      true,
    );
  });
}
