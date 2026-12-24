import "server-only";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { maskAccountNumber } from "@/lib/security/masking";
import { transactionStatusMessage } from "./display";
import { TransactionError } from "./errors";
import {
  dateRangeToBounds,
  dateOnlyToUtcStart,
  type TransactionListQuery,
} from "./validation";
import type {
  TransactionDetailView,
  TransactionListView,
  TransactionPartyView,
  TransactionReferenceView,
  TransactionSummaryView,
  TransactionType,
} from "./view-types";

type TxRow = typeof schema.ledgerTransactions.$inferSelect;
type SalaryPaymentRow = typeof schema.salaryPayments.$inferSelect;
type SalaryAccountRow = typeof schema.salaryAccounts.$inferSelect;
type SplitAllocationRow = typeof schema.splitAllocations.$inferSelect;
type SplitExecutionRow = typeof schema.splitExecutions.$inferSelect;
type TransferRow = typeof schema.transfers.$inferSelect;
type WalletRow = typeof schema.wallets.$inferSelect;
type BeneficiaryRow = typeof schema.beneficiaries.$inferSelect;

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 100;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RECEIPT_TRANSACTION_TYPES = new Set<TransactionType>([
  "salary_received",
  "wallet_allocation",
  "beneficiary_transfer",
  "wallet_to_salary",
]);

function assertUserId(userId: string): void {
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new TransactionError(
      400,
      "VALIDATION_ERROR",
      "A user id is required.",
    );
  }
}

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_LIST_LIMIT;
  if (!Number.isFinite(limit)) return DEFAULT_LIST_LIMIT;
  const floored = Math.floor(limit);
  if (floored < 1) return 1;
  if (floored > MAX_LIST_LIMIT) return MAX_LIST_LIMIT;
  return floored;
}

function normalizeOffset(offset: number | undefined): number {
  if (offset === undefined || !Number.isFinite(offset)) return 0;
  return Math.max(0, Math.floor(offset));
}

function uniqueStrings(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

function uuidOrNull(value: string | null | undefined): string | null {
  if (!value || !UUID_RE.test(value)) return null;
  return value;
}

function metadataString(
  metadata: Record<string, unknown> | null | undefined,
  key: string,
): string | null {
  if (!metadata || typeof metadata !== "object") return null;
  const value = metadata[key];
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function metadataNumber(
  metadata: Record<string, unknown> | null | undefined,
  key: string,
): number | null {
  if (!metadata || typeof metadata !== "object") return null;
  const value = metadata[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function buildWalletFilterSql(walletId: string): SQL {
  const tx = schema.ledgerTransactions;
  return sql`(
    ${tx.metadata}->>'walletId' = ${walletId}
    or (${tx.type} = 'wallet_allocation' and exists (
      select 1 from ${schema.splitAllocations} sa
      where sa.id = ${tx.splitAllocationId}
        and sa.destination_type = 'wallet'
        and sa.destination_id = ${walletId}::uuid
    ))
    or (${tx.type} = 'reversal' and exists (
      select 1 from ${schema.ledgerTransactions} o
      where o.id = ${tx.reversesTransactionId}
        and (
          o.metadata->>'walletId' = ${walletId}
          or (o.type = 'wallet_allocation' and exists (
            select 1 from ${schema.splitAllocations} osa
            where osa.id = o.split_allocation_id
              and osa.destination_type = 'wallet'
              and osa.destination_id = ${walletId}::uuid
          ))
        )
    ))
  )`;
}

function buildBeneficiaryFilterSql(beneficiaryId: string): SQL {
  const tx = schema.ledgerTransactions;
  return sql`(
    ${tx.metadata}->>'beneficiaryId' = ${beneficiaryId}
    or exists (
      select 1 from ${schema.transfers} tr
      where tr.id = ${tx.transferId}
        and tr.beneficiary_id = ${beneficiaryId}::uuid
    )
    or exists (
      select 1 from ${schema.splitAllocations} sa
      where sa.id = ${tx.splitAllocationId}
        and sa.destination_type = 'beneficiary'
        and sa.destination_id = ${beneficiaryId}::uuid
    )
    or (${tx.type} = 'reversal' and exists (
      select 1 from ${schema.ledgerTransactions} o
      where o.id = ${tx.reversesTransactionId}
        and (
          o.metadata->>'beneficiaryId' = ${beneficiaryId}
          or exists (
            select 1 from ${schema.transfers} otr
            where otr.id = o.transfer_id
              and otr.beneficiary_id = ${beneficiaryId}::uuid
          )
          or exists (
            select 1 from ${schema.splitAllocations} osa
            where osa.id = o.split_allocation_id
              and osa.destination_type = 'beneficiary'
              and osa.destination_id = ${beneficiaryId}::uuid
          )
        )
    ))
  )`;
}

function toParty(
  party: Omit<TransactionPartyView, "accountName" | "bankCode" | "bankName" | "accountNumberMasked"> &
    Partial<
      Pick<
        TransactionPartyView,
        "accountName" | "bankCode" | "bankName" | "accountNumberMasked"
      >
    >,
): TransactionPartyView {
  return {
    accountName: null,
    bankCode: null,
    bankName: null,
    accountNumberMasked: null,
    ...party,
  };
}

function salaryParty(salaryAccount: SalaryAccountRow | null): TransactionPartyView {
  return toParty({
    kind: "salary_account",
    id: salaryAccount?.id ?? null,
    name: "Salary account",
    accountName: salaryAccount?.accountName ?? null,
    bankCode: salaryAccount?.bankCode ?? null,
    bankName: salaryAccount?.bankName ?? null,
    accountNumberMasked: salaryAccount?.accountNumber
      ? maskAccountNumber(salaryAccount.accountNumber)
      : null,
  });
}

function walletParty(
  walletId: string | null,
  wallets: Map<string, WalletRow>,
  allocation: SplitAllocationRow | undefined,
): TransactionPartyView {
  const wallet = walletId ? wallets.get(walletId) : undefined;
  const snapshotName =
    allocation &&
    allocation.destinationType === "wallet" &&
    allocation.destinationId === walletId
      ? allocation.destinationName
      : null;
  return toParty({
    kind: "wallet",
    id: wallet?.id ?? walletId,
    name: wallet?.name ?? snapshotName ?? "Wallet",
  });
}

function beneficiaryParty(
  beneficiaryId: string | null,
  beneficiary: BeneficiaryRow | undefined,
  transfer: TransferRow | undefined,
  allocation: SplitAllocationRow | undefined,
): TransactionPartyView {
  const snapshotName =
    allocation &&
    allocation.destinationType === "beneficiary" &&
    allocation.destinationId === beneficiaryId
      ? allocation.destinationName
      : null;
  return toParty({
    kind: "beneficiary",
    id: beneficiary?.id ?? beneficiaryId,
    name:
      beneficiary?.name ??
      snapshotName ??
      transfer?.accountName ??
      "Beneficiary",
    accountName: transfer?.accountName ?? beneficiary?.accountName ?? null,
    bankCode: transfer?.bankCode ?? beneficiary?.bankCode ?? null,
    bankName: beneficiary?.bankName ?? null,
    accountNumberMasked:
      transfer?.accountNumberMasked ?? beneficiary?.accountNumberMasked ?? null,
  });
}

function providerParty(provider: string | null): TransactionPartyView {
  return toParty({
    kind: "external",
    id: null,
    name: provider ? `Payment provider (${provider})` : "Payment provider",
  });
}

function platformParty(): TransactionPartyView {
  return toParty({
    kind: "platform",
    id: null,
    name: "PaySplit platform",
  });
}

function senderParty(payment: SalaryPaymentRow | undefined): TransactionPartyView {
  const sender = payment?.sender;
  if (
    sender &&
    (sender.accountName || sender.accountNumberMasked || sender.bankCode)
  ) {
    return toParty({
      kind: "bank_account",
      id: null,
      name: sender.accountName?.trim() || "Incoming bank transfer",
      accountName: sender.accountName?.trim() || null,
      bankCode: sender.bankCode?.trim() || null,
      accountNumberMasked: sender.accountNumberMasked?.trim() || null,
    });
  }
  return toParty({
    kind: "external",
    id: null,
    name: "Bank transfer",
  });
}

interface HydrationContext {
  rowsById: Map<string, TxRow>;
  salaryPayments: Map<string, SalaryPaymentRow>;
  salaryAccount: SalaryAccountRow | null;
  allocations: Map<string, SplitAllocationRow>;
  executions: Map<string, SplitExecutionRow>;
  transfers: Map<string, TransferRow>;
  wallets: Map<string, WalletRow>;
  beneficiaries: Map<string, BeneficiaryRow>;
  built: Map<string, TransactionSummaryView>;
}

function ownWalletId(
  row: TxRow,
  allocation: SplitAllocationRow | undefined,
): string | null {
  return (
    uuidOrNull(metadataString(row.metadata, "walletId")) ??
    (allocation?.destinationType === "wallet"
      ? uuidOrNull(allocation.destinationId)
      : null)
  );
}

function ownBeneficiaryId(
  row: TxRow,
  allocation: SplitAllocationRow | undefined,
  transfer: TransferRow | undefined,
): string | null {
  return (
    uuidOrNull(metadataString(row.metadata, "beneficiaryId")) ??
    (allocation?.destinationType === "beneficiary"
      ? uuidOrNull(allocation.destinationId)
      : null) ??
    uuidOrNull(transfer?.beneficiaryId)
  );
}

function buildSummary(
  row: TxRow,
  ctx: HydrationContext,
  stack: Set<string> = new Set(),
): TransactionSummaryView {
  const cached = ctx.built.get(row.id);
  if (cached) return cached;

  if (stack.has(row.id)) {
    // Defensive guard against malformed reversal cycles.
    return emptySummary(row);
  }
  stack.add(row.id);

  const payment = row.salaryPaymentId
    ? ctx.salaryPayments.get(row.salaryPaymentId)
    : undefined;
  const allocation = row.splitAllocationId
    ? ctx.allocations.get(row.splitAllocationId)
    : undefined;
  const transfer = row.transferId
    ? ctx.transfers.get(row.transferId)
    : undefined;
  const execution = row.splitExecutionId
    ? ctx.executions.get(row.splitExecutionId)
    : undefined;
  const originalRow = row.reversesTransactionId
    ? ctx.rowsById.get(row.reversesTransactionId)
    : undefined;
  const original = originalRow ? buildSummary(originalRow, ctx, stack) : null;

  const walletId = ownWalletId(row, allocation) ?? original?.walletId ?? null;
  const beneficiaryId =
    ownBeneficiaryId(row, allocation, transfer) ??
    original?.beneficiaryId ??
    null;
  const wallet = walletId ? ctx.wallets.get(walletId) : undefined;
  const beneficiary = beneficiaryId
    ? ctx.beneficiaries.get(beneficiaryId)
    : undefined;

  const salary = salaryParty(ctx.salaryAccount);
  const provider =
    metadataString(row.metadata, "provider") ??
    (row.type === "salary_received" ? payment?.provider : null) ??
    transfer?.provider ??
    original?.provider ??
    null;
  const providerReference =
    metadataString(row.metadata, "providerReference") ??
    (row.type === "salary_received" ? payment?.providerReference : null) ??
    transfer?.providerReference ??
    original?.providerReference ??
    null;

  let source: TransactionPartyView | null = null;
  let destination: TransactionPartyView | null = null;
  switch (row.type) {
    case "salary_received":
      source = senderParty(payment);
      destination = salary;
      break;
    case "wallet_allocation":
      source = salary;
      destination = walletParty(walletId, ctx.wallets, allocation);
      break;
    case "beneficiary_transfer":
      source = salary;
      destination = beneficiaryParty(
        beneficiaryId,
        beneficiary,
        transfer,
        allocation,
      );
      break;
    case "wallet_to_salary":
      source = walletParty(walletId, ctx.wallets, allocation);
      destination = salary;
      break;
    case "fee":
      source = platformParty();
      destination = providerParty(provider);
      break;
    case "reversal":
      source = original?.destination ?? null;
      destination = original?.source ?? null;
      break;
    case "refund":
      source = providerParty(provider);
      destination = salary;
      break;
    default:
      source = null;
      destination = null;
  }

  let feeMinor = 0;
  if (row.type === "salary_received") {
    feeMinor = payment?.feeMinor ?? metadataNumber(row.metadata, "feeMinor") ?? 0;
  } else if (row.type === "beneficiary_transfer") {
    feeMinor = transfer?.feeMinor ?? metadataNumber(row.metadata, "feeMinor") ?? 0;
  } else if (row.type === "fee") {
    feeMinor = row.amountMinor;
  }

  const statusReason =
    row.statusReason ?? transfer?.failureReason ?? original?.statusReason ?? null;
  const statusMessage = transactionStatusMessage(row.status, statusReason, {
    uncertain: transfer?.status === "uncertain",
  });
  const category = wallet?.category ?? beneficiary?.category ?? null;

  const summary: TransactionSummaryView = {
    id: row.id,
    reference: row.reference,
    type: row.type,
    status: row.status,
    statusReason,
    statusMessage,
    amountMinor: row.amountMinor,
    currency: row.currency,
    description: row.description,
    createdAt: row.createdAt.toISOString(),
    postedAt: row.postedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    reversedAt: row.reversedAt?.toISOString() ?? null,
    source,
    destination,
    category,
    walletId,
    beneficiaryId,
    provider,
    providerReference,
    feeMinor,
    feeBearer: metadataString(row.metadata, "feeBearer"),
    reversesTransactionId: row.reversesTransactionId,
    receiptAvailable:
      row.status === "succeeded" && RECEIPT_TRANSACTION_TYPES.has(row.type),
    relatedSplitRule: allocation
      ? {
          id: allocation.ruleId,
          name: allocation.ruleName,
          destinationType: allocation.destinationType,
        }
      : null,
    relatedSplitExecution: execution
      ? {
          id: execution.id,
          reference: execution.reference,
          trigger: execution.trigger,
          status: execution.status,
        }
      : null,
  };

  ctx.built.set(row.id, summary);
  stack.delete(row.id);
  return summary;
}

function emptySummary(row: TxRow): TransactionSummaryView {
  return {
    id: row.id,
    reference: row.reference,
    type: row.type,
    status: row.status,
    statusReason: row.statusReason,
    statusMessage: transactionStatusMessage(row.status, row.statusReason),
    amountMinor: row.amountMinor,
    currency: row.currency,
    description: row.description,
    createdAt: row.createdAt.toISOString(),
    postedAt: row.postedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    reversedAt: row.reversedAt?.toISOString() ?? null,
    source: null,
    destination: null,
    category: null,
    walletId: null,
    beneficiaryId: null,
    provider: null,
    providerReference: null,
    feeMinor: 0,
    feeBearer: null,
    reversesTransactionId: row.reversesTransactionId,
    receiptAvailable: false,
    relatedSplitRule: null,
    relatedSplitExecution: null,
  };
}

interface HydrationResult {
  context: HydrationContext;
  summaries: TransactionSummaryView[];
  summaryFor(rowId: string): TransactionSummaryView | null;
}

async function hydrateTransactions(
  userId: string,
  rows: TxRow[],
  db: Database,
): Promise<HydrationResult> {
  const rowsById = new Map<string, TxRow>();
  for (const row of rows) rowsById.set(row.id, row);

  const missingOriginalIds = uniqueStrings(
    rows
      .map((row) => row.reversesTransactionId)
      .filter((id): id is string => Boolean(id && !rowsById.has(id))),
  );
  if (missingOriginalIds.length > 0) {
    const originalRows = await db
      .select()
      .from(schema.ledgerTransactions)
      .where(
        and(
          eq(schema.ledgerTransactions.userId, userId),
          inArray(schema.ledgerTransactions.id, missingOriginalIds),
        ),
      );
    for (const row of originalRows) rowsById.set(row.id, row);
  }

  const allRows = [...rowsById.values()];
  const salaryPaymentIds = uniqueStrings(
    allRows.map((row) => row.salaryPaymentId),
  );
  const allocationIds = uniqueStrings(
    allRows.map((row) => row.splitAllocationId),
  );
  const executionIds = uniqueStrings(allRows.map((row) => row.splitExecutionId));
  const transferIds = uniqueStrings(allRows.map((row) => row.transferId));

  const [payments, allocations, executions, transfers, salaryAccounts] =
    await Promise.all([
      salaryPaymentIds.length > 0
        ? db
            .select()
            .from(schema.salaryPayments)
            .where(
              and(
                eq(schema.salaryPayments.userId, userId),
                inArray(schema.salaryPayments.id, salaryPaymentIds),
              ),
            )
        : Promise.resolve([] as SalaryPaymentRow[]),
      allocationIds.length > 0
        ? db
            .select()
            .from(schema.splitAllocations)
            .where(inArray(schema.splitAllocations.id, allocationIds))
        : Promise.resolve([] as SplitAllocationRow[]),
      executionIds.length > 0
        ? db
            .select()
            .from(schema.splitExecutions)
            .where(
              and(
                eq(schema.splitExecutions.userId, userId),
                inArray(schema.splitExecutions.id, executionIds),
              ),
            )
        : Promise.resolve([] as SplitExecutionRow[]),
      transferIds.length > 0
        ? db
            .select()
            .from(schema.transfers)
            .where(
              and(
                eq(schema.transfers.userId, userId),
                inArray(schema.transfers.id, transferIds),
              ),
            )
        : Promise.resolve([] as TransferRow[]),
      db
        .select()
        .from(schema.salaryAccounts)
        .where(eq(schema.salaryAccounts.userId, userId))
        .limit(1),
    ]);

  const allocationById = new Map(
    allocations.map((allocation) => [allocation.id, allocation]),
  );
  const transferById = new Map(transfers.map((transfer) => [transfer.id, transfer]));

  const walletIds = uniqueStrings([
    ...allRows.map((row) => uuidOrNull(metadataString(row.metadata, "walletId"))),
    ...allocations
      .filter((allocation) => allocation.destinationType === "wallet")
      .map((allocation) => uuidOrNull(allocation.destinationId)),
  ]);
  const beneficiaryIds = uniqueStrings([
    ...allRows.map((row) =>
      uuidOrNull(metadataString(row.metadata, "beneficiaryId")),
    ),
    ...allocations
      .filter((allocation) => allocation.destinationType === "beneficiary")
      .map((allocation) => uuidOrNull(allocation.destinationId)),
    ...transfers.map((transfer) => uuidOrNull(transfer.beneficiaryId)),
  ]);

  const [wallets, beneficiaries] = await Promise.all([
    walletIds.length > 0
      ? db
          .select()
          .from(schema.wallets)
          .where(
            and(
              eq(schema.wallets.userId, userId),
              inArray(schema.wallets.id, walletIds),
            ),
          )
      : Promise.resolve([] as WalletRow[]),
    beneficiaryIds.length > 0
      ? db
          .select()
          .from(schema.beneficiaries)
          .where(
            and(
              eq(schema.beneficiaries.userId, userId),
              inArray(schema.beneficiaries.id, beneficiaryIds),
            ),
          )
      : Promise.resolve([] as BeneficiaryRow[]),
  ]);

  const context: HydrationContext = {
    rowsById,
    salaryPayments: new Map(payments.map((payment) => [payment.id, payment])),
    salaryAccount: salaryAccounts[0] ?? null,
    allocations: allocationById,
    executions: new Map(
      executions.map((execution) => [execution.id, execution]),
    ),
    transfers: transferById,
    wallets: new Map(wallets.map((wallet) => [wallet.id, wallet])),
    beneficiaries: new Map(
      beneficiaries.map((beneficiary) => [beneficiary.id, beneficiary]),
    ),
    built: new Map(),
  };

  const summaries = rows.map((row) => buildSummary(row, context));

  return {
    context,
    summaries,
    summaryFor(rowId: string): TransactionSummaryView | null {
      const row = rowsById.get(rowId);
      if (!row) return null;
      return context.built.get(row.id) ?? buildSummary(row, context);
    },
  };
}

/**
 * List the signed-in user's ledger transactions newest first. Supports type,
 * status, wallet, beneficiary, date range and search filters with paging.
 */
export async function listTransactions(
  userId: string,
  query: TransactionListQuery = {},
  dbOverride?: Database,
): Promise<TransactionListView> {
  assertUserId(userId);
  const db = dbOverride ?? getDb();
  const limit = normalizeLimit(query.limit);
  const offset = normalizeOffset(query.offset);
  const type = query.type ?? "all";
  const status = query.status ?? "all";

  const filters: SQL[] = [eq(schema.ledgerTransactions.userId, userId)];
  if (type !== "all") {
    filters.push(eq(schema.ledgerTransactions.type, type));
  }
  if (status !== "all") {
    filters.push(eq(schema.ledgerTransactions.status, status));
  }
  if (query.from) {
    filters.push(
      gte(schema.ledgerTransactions.createdAt, dateOnlyToUtcStart(query.from)),
    );
  }
  if (query.to) {
    const endExclusive = dateOnlyToUtcStart(query.to);
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
    filters.push(lt(schema.ledgerTransactions.createdAt, endExclusive));
  }
  if (query.walletId) {
    filters.push(buildWalletFilterSql(query.walletId));
  }
  if (query.beneficiaryId) {
    filters.push(buildBeneficiaryFilterSql(query.beneficiaryId));
  }
  if (query.search && query.search.trim().length > 0) {
    const pattern = `%${escapeLikePattern(query.search.trim())}%`;
    const searchCondition = or(
      ilike(schema.ledgerTransactions.description, pattern),
      ilike(schema.ledgerTransactions.reference, pattern),
    );
    if (searchCondition) filters.push(searchCondition);
  }

  const where = and(...filters);
  const [countRow] = await db
    .select({ total: sql<string>`count(*)::text` })
    .from(schema.ledgerTransactions)
    .where(where);
  const total = Number(countRow?.total ?? "0");

  const rows = await db
    .select()
    .from(schema.ledgerTransactions)
    .where(where)
    .orderBy(
      desc(schema.ledgerTransactions.createdAt),
      desc(schema.ledgerTransactions.id),
    )
    .limit(limit)
    .offset(offset);

  const hydrated = await hydrateTransactions(userId, rows, db);

  return {
    transactions: hydrated.summaries,
    pagination: {
      limit,
      offset,
      total,
      hasMore: offset + rows.length < total,
    },
  };
}

/**
 * All user transactions whose createdAt falls in the inclusive UTC date range,
 * oldest first. Used to build reconciling CSV/PDF statements.
 */
export async function listTransactionsForDateRange(
  userId: string,
  from: string,
  to: string,
  dbOverride?: Database,
): Promise<TransactionSummaryView[]> {
  assertUserId(userId);
  const db = dbOverride ?? getDb();
  const { start, endExclusive } = dateRangeToBounds(from, to);

  const rows = await db
    .select()
    .from(schema.ledgerTransactions)
    .where(
      and(
        eq(schema.ledgerTransactions.userId, userId),
        gte(schema.ledgerTransactions.createdAt, start),
        lt(schema.ledgerTransactions.createdAt, endExclusive),
      ),
    )
    .orderBy(
      asc(schema.ledgerTransactions.createdAt),
      asc(schema.ledgerTransactions.id),
    );

  const hydrated = await hydrateTransactions(userId, rows, db);
  return hydrated.summaries;
}

async function getHydratedTransaction(
  userId: string,
  transactionId: string,
  db: Database,
): Promise<{
  row: TxRow;
  summary: TransactionSummaryView;
  hydration: HydrationResult;
} | null> {
  const [row] = await db
    .select()
    .from(schema.ledgerTransactions)
    .where(
      and(
        eq(schema.ledgerTransactions.userId, userId),
        eq(schema.ledgerTransactions.id, transactionId),
      ),
    )
    .limit(1);
  if (!row) return null;

  const hydration = await hydrateTransactions(userId, [row], db);
  const summary = hydration.summaries[0];
  if (!summary) return null;
  return { row, summary, hydration };
}

/**
 * Full detail for one transaction owned by the user, including FR-23 fields,
 * linked split rule/execution, provider reference, fees and reversal links.
 */
export async function getTransactionDetail(
  userId: string,
  transactionId: string,
  dbOverride?: Database,
): Promise<TransactionDetailView> {
  assertUserId(userId);
  const db = dbOverride ?? getDb();
  const hydrated = await getHydratedTransaction(userId, transactionId, db);
  if (!hydrated) {
    throw new TransactionError(
      404,
      "TRANSACTION_NOT_FOUND",
      "Transaction not found.",
    );
  }

  const { row, summary, hydration } = hydrated;

  const [reversingRow] = await db
    .select({
      id: schema.ledgerTransactions.id,
      reference: schema.ledgerTransactions.reference,
      createdAt: schema.ledgerTransactions.createdAt,
    })
    .from(schema.ledgerTransactions)
    .where(
      and(
        eq(schema.ledgerTransactions.userId, userId),
        eq(schema.ledgerTransactions.reversesTransactionId, row.id),
      ),
    )
    .limit(1);

  const originalSummary = row.reversesTransactionId
    ? hydration.summaryFor(row.reversesTransactionId)
    : null;
  const reversesTransaction: TransactionReferenceView | null = originalSummary
    ? {
        id: originalSummary.id,
        reference: originalSummary.reference,
        type: originalSummary.type,
        status: originalSummary.status,
      }
    : null;

  return {
    ...summary,
    reversesTransaction,
    reversedByTransaction: reversingRow
      ? {
          id: reversingRow.id,
          reference: reversingRow.reference,
          createdAt: reversingRow.createdAt.toISOString(),
        }
      : null,
  };
}

export type {
  TransactionDetailView,
  TransactionListView,
  TransactionSummaryView,
} from "./view-types";
