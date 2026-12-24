import {
  ArrowLeftRight,
  LayoutDashboard,
  Settings,
  Split,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export interface AppNavItem {
  label: string;
  href: string;
  icon: LucideIcon;
}

export const APP_NAV_ITEMS: readonly AppNavItem[] = [
  { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
  { label: "Wallets", href: "/wallets", icon: Wallet },
  { label: "Beneficiaries", href: "/beneficiaries", icon: Users },
  { label: "Split", href: "/split", icon: Split },
  { label: "Transactions", href: "/transactions", icon: ArrowLeftRight },
  { label: "Settings", href: "/settings", icon: Settings },
];

export function isNavItemActive(href: string, activeHref: string): boolean {
  return activeHref === href || activeHref.startsWith(`${href}/`);
}
