import {
  GraduationCap,
  HeartHandshake,
  House,
  PlugZap,
  ReceiptText,
  UserRound,
  Users,
} from "lucide-react";
import type { BeneficiaryCategory } from "@/lib/beneficiaries/validation";
import { cn } from "@/lib/utils";

export function BeneficiaryCategoryIcon({
  category,
  className,
}: {
  category: BeneficiaryCategory;
  className?: string;
}) {
  const iconClass = cn("size-[18px]", className);
  switch (category) {
    case "family":
      return <HeartHandshake className={iconClass} aria-hidden="true" />;
    case "personal":
      return <UserRound className={iconClass} aria-hidden="true" />;
    case "rent":
      return <House className={iconClass} aria-hidden="true" />;
    case "utilities":
      return <PlugZap className={iconClass} aria-hidden="true" />;
    case "education":
      return <GraduationCap className={iconClass} aria-hidden="true" />;
    case "bills":
      return <ReceiptText className={iconClass} aria-hidden="true" />;
    case "other":
      return <Users className={iconClass} aria-hidden="true" />;
  }
}
