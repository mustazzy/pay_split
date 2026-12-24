import "server-only";
import { eq } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import {
  PLATFORM_LEDGER_ACCOUNTS,
  userSalaryAccountCode,
  userWalletAccountCode,
  type PlatformLedgerAccountCode,
} from "./constants";
import { ledgerExecutor, withLedgerTransaction, type LedgerTx } from "./db";
import { LedgerError } from "./errors";
import type {
  LedgerAccountRow,
  LedgerAccountType,
  LedgerNormalBalance,
  LedgerOwnerType,
} from "./types";

export interface EnsureLedgerAccountInput {
  code: string;
  name: string;
  type: LedgerAccountType;
  normalBalance: LedgerNormalBalance;
  ownerType?: LedgerOwnerType;
  ownerId?: string | null;
  currency?: string;
}

export type PlatformLedgerAccounts = Record<
  PlatformLedgerAccountCode,
  LedgerAccountRow
>;

const ACCOUNT_TYPES = new Set<string>(schema.ledgerAccountTypeEnum.enumValues);
const NORMAL_BALANCES = new Set<string>(
  schema.ledgerNormalBalanceEnum.enumValues,
);
const OWNER_TYPES = new Set<string>(schema.ledgerOwnerTypeEnum.enumValues);
const CURRENCY_RE = /^[A-Z]{3}$/;

interface NormalizedAccountDefinition {
  code: string;
  name: string;
  type: LedgerAccountType;
  normalBalance: LedgerNormalBalance;
  ownerType: LedgerOwnerType;
  ownerId: string | null;
  currency: string;
}

function normalizeAccountDefinition(
  input: EnsureLedgerAccountInput,
): NormalizedAccountDefinition {
  if (!input || typeof input !== "object") {
    throw new LedgerError("INVALID_INPUT", "Ledger account details are required.");
  }
  if (typeof input.code !== "string" || input.code.trim().length === 0) {
    throw new LedgerError("INVALID_INPUT", "Ledger account code is required.");
  }
  const code = input.code.trim();
  if (code !== input.code) {
    throw new LedgerError(
      "INVALID_INPUT",
      "Ledger account code must not have leading or trailing whitespace.",
    );
  }
  if (typeof input.name !== "string" || input.name.trim().length === 0) {
    throw new LedgerError("INVALID_INPUT", "Ledger account name is required.");
  }
  if (!ACCOUNT_TYPES.has(input.type)) {
    throw new LedgerError("INVALID_INPUT", "Invalid ledger account type.");
  }
  if (!NORMAL_BALANCES.has(input.normalBalance)) {
    throw new LedgerError(
      "INVALID_INPUT",
      "Invalid ledger account normal balance.",
    );
  }
  const ownerType = input.ownerType ?? "platform";
  if (!OWNER_TYPES.has(ownerType)) {
    throw new LedgerError("INVALID_INPUT", "Invalid ledger account owner type.");
  }
  const rawOwnerId = input.ownerId ?? null;
  if (ownerType === "platform") {
    if (rawOwnerId !== null) {
      throw new LedgerError(
        "INVALID_INPUT",
        "Platform ledger accounts must not have an owner id.",
      );
    }
  } else if (typeof rawOwnerId !== "string" || rawOwnerId.trim().length === 0) {
    throw new LedgerError(
      "INVALID_INPUT",
      "Owned ledger accounts require an owner id.",
    );
  }
  const currency = input.currency ?? "NGN";
  if (!CURRENCY_RE.test(currency)) {
    throw new LedgerError(
      "INVALID_INPUT",
      "Ledger account currency must be a 3-letter ISO code.",
    );
  }
  return {
    code,
    name: input.name.trim(),
    type: input.type,
    normalBalance: input.normalBalance,
    ownerType,
    ownerId: rawOwnerId,
    currency,
  };
}

function assertAccountMatches(
  existing: LedgerAccountRow,
  expected: NormalizedAccountDefinition,
): void {
  if (
    existing.type !== expected.type ||
    existing.normalBalance !== expected.normalBalance ||
    existing.ownerType !== expected.ownerType ||
    (existing.ownerId ?? null) !== expected.ownerId ||
    existing.currency !== expected.currency
  ) {
    throw new LedgerError(
      "ACCOUNT_MISMATCH",
      `Ledger account ${expected.code} already exists with different attributes.`,
      409,
    );
  }
}

async function ensureLedgerAccountInTx(
  tx: LedgerTx,
  input: EnsureLedgerAccountInput,
): Promise<LedgerAccountRow> {
  const expected = normalizeAccountDefinition(input);
  const executor = ledgerExecutor(tx);

  const [inserted] = await executor
    .insert(schema.ledgerAccounts)
    .values(expected)
    .onConflictDoNothing({ target: schema.ledgerAccounts.code })
    .returning();

  if (inserted) return inserted;

  const [existing] = await executor
    .select()
    .from(schema.ledgerAccounts)
    .where(eq(schema.ledgerAccounts.code, expected.code))
    .limit(1);
  if (!existing) {
    throw new LedgerError(
      "ACCOUNT_NOT_FOUND",
      `Ledger account ${expected.code} could not be created or loaded.`,
      404,
    );
  }
  assertAccountMatches(existing, expected);
  return existing;
}

export async function ensureLedgerAccount(
  input: EnsureLedgerAccountInput,
  tx?: LedgerTx,
): Promise<LedgerAccountRow> {
  return withLedgerTransaction(
    (inner) => ensureLedgerAccountInTx(inner, input),
    tx,
  );
}

export async function getLedgerAccountByCode(
  code: string,
  tx?: LedgerTx,
): Promise<LedgerAccountRow | null> {
  const [row] = await ledgerExecutor(tx)
    .select()
    .from(schema.ledgerAccounts)
    .where(eq(schema.ledgerAccounts.code, code))
    .limit(1);
  return row ?? null;
}

export async function ensurePlatformAccounts(
  tx?: LedgerTx,
): Promise<PlatformLedgerAccounts> {
  return withLedgerTransaction(async (inner) => {
    const accounts = {} as PlatformLedgerAccounts;
    for (const definition of PLATFORM_LEDGER_ACCOUNTS) {
      accounts[definition.code] = await ensureLedgerAccountInTx(inner, {
        ...definition,
        ownerType: "platform",
        ownerId: null,
        currency: "NGN",
      });
    }
    return accounts;
  }, tx);
}

export async function ensureUserSalaryAccount(
  userId: string,
  tx?: LedgerTx,
): Promise<LedgerAccountRow> {
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new LedgerError("INVALID_INPUT", "User id is required.");
  }
  return ensureLedgerAccount(
    {
      code: userSalaryAccountCode(userId),
      name: "User salary account",
      type: "liability",
      normalBalance: "credit",
      ownerType: "user",
      ownerId: userId,
      currency: "NGN",
    },
    tx,
  );
}

export async function ensureWalletAccount(
  walletId: string,
  tx?: LedgerTx,
): Promise<LedgerAccountRow> {
  if (typeof walletId !== "string" || walletId.trim().length === 0) {
    throw new LedgerError("INVALID_INPUT", "Wallet id is required.");
  }
  return ensureLedgerAccount(
    {
      code: userWalletAccountCode(walletId),
      name: "User wallet",
      type: "liability",
      normalBalance: "credit",
      ownerType: "wallet",
      ownerId: walletId,
      currency: "NGN",
    },
    tx,
  );
}
