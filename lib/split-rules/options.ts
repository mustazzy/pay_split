import type { BeneficiaryView } from "@/lib/beneficiaries/view-types";
import { formatMinorUnits } from "@/lib/format/money";
import { walletCategoryLabel } from "@/lib/wallets/display";
import type { WalletSummaryView } from "@/lib/wallets/view-types";
import type { SplitRuleDestinationOption, SplitRuleView } from "./view-types";

function destinationRuleKey(type: string, id: string): string {
  return `${type}:${id}`;
}

export function buildSplitRuleDestinationOptions(
  wallets: WalletSummaryView[],
  beneficiaries: BeneficiaryView[],
  rules: SplitRuleView[] = [],
): SplitRuleDestinationOption[] {
  const ruleByDestination = new Map<string, string>();
  for (const rule of rules) {
    if (rule.deletedAt) continue;
    const key = destinationRuleKey(rule.destinationType, rule.destinationId);
    if (!ruleByDestination.has(key)) {
      ruleByDestination.set(key, rule.id);
    }
  }

  return [
    ...wallets.map((wallet) => ({
      type: "wallet" as const,
      id: wallet.id,
      name: wallet.name,
      detail: `${walletCategoryLabel(wallet.category)} · ${formatMinorUnits(
        wallet.balance.availableBalanceMinor,
        wallet.currency,
      )} available`,
      existingRuleId:
        ruleByDestination.get(destinationRuleKey("wallet", wallet.id)) ?? null,
    })),
    ...beneficiaries.map((beneficiary) => ({
      type: "beneficiary" as const,
      id: beneficiary.id,
      name: beneficiary.name,
      detail: `${beneficiary.bankName} · ${beneficiary.accountNumberMasked}`,
      existingRuleId:
        ruleByDestination.get(
          destinationRuleKey("beneficiary", beneficiary.id),
        ) ?? null,
    })),
  ];
}
