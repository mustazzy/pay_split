import {
  GraduationCap,
  House,
  PiggyBank,
  Plane,
  ReceiptText,
  ShieldCheck,
  TrendingUp,
  Wallet,
} from "lucide-react";
import type { WalletCategory } from "@/lib/wallets/validation";
import { cn } from "@/lib/utils";

export function WalletCategoryIcon({
  category,
  className,
}: {
  category: WalletCategory;
  className?: string;
}) {
  const iconClass = cn("size-[18px]", className);
  switch (category) {
    case "savings":
      return <PiggyBank className={iconClass} aria-hidden="true" />;
    case "emergency":
      return <ShieldCheck className={iconClass} aria-hidden="true" />;
    case "rent":
      return <House className={iconClass} aria-hidden="true" />;
    case "bills":
      return <ReceiptText className={iconClass} aria-hidden="true" />;
    case "education":
      return <GraduationCap className={iconClass} aria-hidden="true" />;
    case "travel":
      return <Plane className={iconClass} aria-hidden="true" />;
    case "investment":
      return <TrendingUp className={iconClass} aria-hidden="true" />;
    case "other":
      return <Wallet className={iconClass} aria-hidden="true" />;
  }
}
