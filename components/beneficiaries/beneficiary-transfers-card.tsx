import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  RotateCcw,
  Send,
  XCircle,
} from "lucide-react";
import {
  StatusBadge,
  type StatusBadgeTone,
} from "@/components/dashboard/status-badge";
import {
  beneficiaryTransferGuidance,
  beneficiaryTransferStatusLabel,
} from "@/lib/beneficiaries/display";
import type {
  BeneficiaryTransferStatus,
  BeneficiaryTransferSummaryView,
} from "@/lib/beneficiaries/view-types";
import { formatTimestamp } from "@/lib/format/date";
import { formatMinorUnits } from "@/lib/format/money";
import { cn } from "@/lib/utils";

function statusTone(status: BeneficiaryTransferStatus): StatusBadgeTone {
  switch (status) {
    case "succeeded":
      return "success";
    case "initiated":
    case "pending":
    case "processing":
    case "uncertain":
      return "warning";
    case "failed":
      return "danger";
    case "reversed":
      return "neutral";
  }
}

function StatusIcon({ status }: { status: BeneficiaryTransferStatus }) {
  const className = "size-3.5 shrink-0";
  switch (status) {
    case "succeeded":
      return <CheckCircle2 className={className} aria-hidden="true" />;
    case "failed":
      return <XCircle className={className} aria-hidden="true" />;
    case "reversed":
      return <RotateCcw className={className} aria-hidden="true" />;
    case "uncertain":
      return <AlertTriangle className={className} aria-hidden="true" />;
    case "initiated":
    case "pending":
    case "processing":
      return <Clock3 className={className} aria-hidden="true" />;
  }
}

function failureReasonLabel(reason: string): string {
  const normalised = reason.replace(/_/g, " ").trim();
  if (!normalised) return reason;
  return normalised.charAt(0).toUpperCase() + normalised.slice(1);
}

function TransferRow({
  transfer,
  beneficiaryName,
}: {
  transfer: BeneficiaryTransferSummaryView;
  beneficiaryName: string;
}) {
  const muted = transfer.status === "failed" || transfer.status === "reversed";
  const guidance = beneficiaryTransferGuidance(transfer.status);

  return (
    <li className="py-3.5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start gap-3">
        <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <Send className="size-[17px]" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <p className="text-sm font-semibold text-foreground">
            Payout to {beneficiaryName}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <StatusBadge tone={statusTone(transfer.status)}>
              <StatusIcon status={transfer.status} />
              {beneficiaryTransferStatusLabel(transfer.status)}
            </StatusBadge>
            <span className="text-[0.75rem] tabular-nums text-muted-foreground">
              {formatTimestamp(transfer.createdAt)}
            </span>
          </div>
          <p className="mt-1.5 text-[0.75rem] break-all text-muted-foreground">
            Ref {transfer.providerReference}
          </p>
          {transfer.failureReason ? (
            <p className="mt-2 text-[0.8125rem] leading-relaxed text-destructive">
              Reason: {failureReasonLabel(transfer.failureReason)}
            </p>
          ) : null}
          {guidance ? (
            <p className="mt-1.5 text-[0.8125rem] leading-relaxed text-muted-foreground">
              {guidance}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <p
            className={cn(
              "text-sm font-semibold tabular-nums",
              muted ? "text-muted-foreground" : "text-foreground",
            )}
          >
            {formatMinorUnits(transfer.amountMinor, transfer.currency)}
          </p>
          {transfer.feeMinor > 0 ? (
            <p className="text-[0.75rem] tabular-nums text-muted-foreground">
              Fee {formatMinorUnits(transfer.feeMinor, transfer.currency)}
            </p>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export function BeneficiaryTransfersCard({
  beneficiaryName,
  transfers,
}: {
  beneficiaryName: string;
  transfers: BeneficiaryTransferSummaryView[];
}) {
  return (
    <section
      aria-labelledby="beneficiary-transfers-heading"
      className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="beneficiary-transfers-heading"
            className="font-display text-lg font-semibold tracking-[-0.02em] text-foreground"
          >
            Transfers
          </h2>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
            Recent payouts sent to this beneficiary when a split rule runs.
          </p>
        </div>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <Send className="size-[18px]" aria-hidden="true" />
        </span>
      </div>

      {transfers.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-secondary/25 px-5 py-7 text-center">
          <h3 className="text-sm font-semibold text-foreground">
            No transfers yet
          </h3>
          <p className="mx-auto mt-1 max-w-sm text-[0.8125rem] leading-relaxed text-muted-foreground">
            When a split rule pays this beneficiary, each transfer will appear
            here with its status and reference.
          </p>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-border/70">
          {transfers.map((transfer) => (
            <TransferRow
              key={transfer.id}
              transfer={transfer}
              beneficiaryName={beneficiaryName}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
