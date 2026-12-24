import { cn } from "@/lib/utils";
import type { AdminBadgeTone } from "@/lib/admin/display";

const TONE_CLASSES: Record<AdminBadgeTone, string> = {
  success: "border-success/25 bg-success-muted text-success",
  warning: "border-warning/25 bg-warning-muted text-warning",
  danger: "border-destructive/25 bg-destructive/[0.07] text-destructive",
  neutral: "border-border bg-secondary text-muted-foreground",
};

export function AdminStatusBadge({
  tone = "neutral",
  children,
}: {
  tone?: AdminBadgeTone;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
        TONE_CLASSES[tone],
      )}
    >
      {children}
    </span>
  );
}
