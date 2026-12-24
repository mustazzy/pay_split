"use client";

import { useEffect, useRef } from "react";
import { Download } from "lucide-react";
import { ButtonAnchor } from "@/components/ui/button-link";
import { cn } from "@/lib/utils";

export function ReceiptDownloadLink({
  href,
  autoDownload = false,
  className,
}: {
  href: string;
  autoDownload?: boolean;
  className?: string;
}) {
  const autoTriggered = useRef(false);

  useEffect(() => {
    if (!autoDownload || autoTriggered.current) return;
    autoTriggered.current = true;
    const link = document.createElement("a");
    link.href = href;
    link.download = "";
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }, [autoDownload, href]);

  return (
    <ButtonAnchor
      href={href}
      download
      className={cn(
        "h-11 w-full rounded-xl px-4 text-[0.875rem] font-semibold",
        className,
      )}
    >
      <Download aria-hidden="true" />
      Download receipt
    </ButtonAnchor>
  );
}
