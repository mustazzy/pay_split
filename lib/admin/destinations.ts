import "server-only";
import { desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import type {
  AdminDestinationOutcomeView,
  AdminUserDestinationRuleView,
  AdminUserDestinationView,
} from "./view-types";

const MAX_OUTCOMES_PER_RULE = 5;

function toOutcome(
  allocation: typeof schema.splitAllocations.$inferSelect,
  execution: typeof schema.splitExecutions.$inferSelect,
): AdminDestinationOutcomeView {
  return {
    executionId: execution.id,
    executionReference: execution.reference,
    executionStatus: execution.status,
    triggeredAt: execution.createdAt.toISOString(),
    status: allocation.status,
    requestedMinor: allocation.requestedMinor,
    allocatedMinor: allocation.allocatedMinor,
    skipReason: allocation.skipReason,
    reason: allocation.reason,
  };
}

/**
 * Every wallet and beneficiary for a user (active and soft-deleted) with the
 * linked split rule and its latest execution outcomes. Allocation rows keep
 * snapshots, so the history stays available after edits or removal.
 */
export async function getAdminUserDestinations(
  userId: string,
): Promise<AdminUserDestinationView[]> {
  const db = getDb();
  const [walletRows, beneficiaryRows, ruleRows] = await Promise.all([
    db
      .select()
      .from(schema.wallets)
      .where(eq(schema.wallets.userId, userId))
      .orderBy(desc(schema.wallets.createdAt), desc(schema.wallets.id)),
    db
      .select()
      .from(schema.beneficiaries)
      .where(eq(schema.beneficiaries.userId, userId))
      .orderBy(desc(schema.beneficiaries.createdAt), desc(schema.beneficiaries.id)),
    db
      .select()
      .from(schema.splitRules)
      .where(eq(schema.splitRules.userId, userId))
      .orderBy(schema.splitRules.priority, schema.splitRules.createdAt),
  ]);

  const ruleIds = ruleRows.map((rule) => rule.id);
  const outcomeRows =
    ruleIds.length > 0
      ? await db
          .select({
            allocation: schema.splitAllocations,
            execution: schema.splitExecutions,
          })
          .from(schema.splitAllocations)
          .innerJoin(
            schema.splitExecutions,
            eq(schema.splitAllocations.executionId, schema.splitExecutions.id),
          )
          .where(inArray(schema.splitAllocations.ruleId, ruleIds))
          .orderBy(
            desc(schema.splitExecutions.createdAt),
            desc(schema.splitAllocations.createdAt),
          )
      : [];

  const outcomesByRule = new Map<string, AdminDestinationOutcomeView[]>();
  for (const row of outcomeRows) {
    const list = outcomesByRule.get(row.allocation.ruleId) ?? [];
    if (list.length < MAX_OUTCOMES_PER_RULE) {
      list.push(toOutcome(row.allocation, row.execution));
      outcomesByRule.set(row.allocation.ruleId, list);
    }
  }

  const ruleByWallet = new Map<string, AdminUserDestinationRuleView>();
  const ruleByBeneficiary = new Map<string, AdminUserDestinationRuleView>();
  for (const rule of ruleRows) {
    const view: AdminUserDestinationRuleView = {
      id: rule.id,
      name: rule.name,
      method: rule.method,
      value: rule.value,
      priority: rule.priority,
      status: rule.status,
      deletedAt: rule.deletedAt?.toISOString() ?? null,
      createdAt: rule.createdAt.toISOString(),
      outcomes: outcomesByRule.get(rule.id) ?? [],
    };
    if (rule.walletId) ruleByWallet.set(rule.walletId, view);
    if (rule.beneficiaryId) ruleByBeneficiary.set(rule.beneficiaryId, view);
  }

  const wallets: AdminUserDestinationView[] = walletRows.map((wallet) => ({
    type: "wallet",
    id: wallet.id,
    name: wallet.name,
    category: wallet.category,
    bankName: null,
    accountNumberMasked: null,
    targetAmountMinor: wallet.targetAmountMinor,
    deletedAt: wallet.deletedAt?.toISOString() ?? null,
    createdAt: wallet.createdAt.toISOString(),
    rule: ruleByWallet.get(wallet.id) ?? null,
  }));

  const beneficiaries: AdminUserDestinationView[] = beneficiaryRows.map(
    (beneficiary) => ({
      type: "beneficiary",
      id: beneficiary.id,
      name: beneficiary.name,
      category: beneficiary.category,
      bankName: beneficiary.bankName,
      accountNumberMasked: beneficiary.accountNumberMasked,
      targetAmountMinor: null,
      deletedAt: beneficiary.deletedAt?.toISOString() ?? null,
      createdAt: beneficiary.createdAt.toISOString(),
      rule: ruleByBeneficiary.get(beneficiary.id) ?? null,
    }),
  );

  return [...wallets, ...beneficiaries];
}
