import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { env } from "@/lib/env";
import { formatMinorUnits } from "@/lib/format/money";
import { hasMailSenderOverride, sendMail } from "@/lib/mailer";
import { maskSensitiveText } from "@/lib/security/masking";

export type UserNotificationType =
  | "kyc_result"
  | "salary_received"
  | "split_summary"
  | "transfer_receipt"
  | "transfer_failed";

export type NotificationPreferenceKey =
  | "notifySalaryReceived"
  | "notifySplitSummary"
  | "notifyReceipts";

export interface NotificationResult {
  status: "sent" | "skipped" | "failed" | "duplicate" | "no_recipient";
  eventKey: string;
  notificationId?: string;
  messageId?: string;
}

interface SendUserNotificationInput {
  userId: string;
  eventKey: string;
  type: UserNotificationType;
  subject: string;
  text: string;
  html: string;
  /**
   * Optional preference that controls this email. Omit for mandatory
   * security, legal, compliance and service notices, which always send.
   */
  preference?: NotificationPreferenceKey;
}

export type KycResultNotificationStatus =
  | "approved"
  | "rejected"
  | "action_required"
  | "reverification_required";

export interface NotificationOptions {
  db?: ReturnType<typeof getDb>;
}

const TERMINAL_EXECUTION_STATUSES = new Set([
  "successful",
  "partially_completed",
  "failed",
]);

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderHtml(input: {
  heading: string;
  lines: string[];
  linkPath: string;
  linkLabel: string;
}): string {
  const paragraphs = input.lines
    .map(
      (line) =>
        `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#0f324a;">${escapeHtml(
          line,
        )}</p>`,
    )
    .join("");
  const link = `${env.APP_URL}${input.linkPath}`;
  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f7f7f7;font-family:Inter,Arial,sans-serif;">
    <div style="max-width:560px;margin:0 auto;padding:28px;background:#ffffff;border:1px solid #e5e7eb;border-radius:16px;">
      <p style="margin:0 0 8px;font-size:12px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#5b6b78;">PaySplit</p>
      <h1 style="margin:0 0 18px;font-size:22px;line-height:1.3;color:#0f324a;">${escapeHtml(
        input.heading,
      )}</h1>
      ${paragraphs}
      <p style="margin:20px 0 0;font-size:14px;line-height:1.6;"><a href="${escapeHtml(
        link,
      )}" style="color:#1d7fc4;font-weight:600;">${escapeHtml(
        input.linkLabel,
      )}</a></p>
      <p style="margin:24px 0 0;font-size:12px;line-height:1.5;color:#5b6b78;">This is an automated PaySplit email. Never share your password or verification codes.</p>
    </div>
  </body>
</html>`;
}

function isTestRuntimeWithoutMailCapture(): boolean {
  const isTestRuntime =
    process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
  return isTestRuntime && !hasMailSenderOverride();
}

async function isPreferenceEnabled(
  db: ReturnType<typeof getDb>,
  userId: string,
  key: NotificationPreferenceKey,
): Promise<boolean> {
  const [profile] = await db
    .select({
      notifySalaryReceived: schema.userProfiles.notifySalaryReceived,
      notifySplitSummary: schema.userProfiles.notifySplitSummary,
      notifyReceipts: schema.userProfiles.notifyReceipts,
    })
    .from(schema.userProfiles)
    .where(eq(schema.userProfiles.userId, userId))
    .limit(1);
  if (!profile) return true;
  return profile[key] !== false;
}

/**
 * Deliver one transactional email using the `notifications` table as a
 * deterministic outbox/deduplication log. The unique `event_key` guarantees
 * one email per event even when webhooks or reconciliation replay.
 *
 * Delivery failures are recorded on the notification row and never thrown:
 * notification preferences and email delivery must not change the execution
 * or status of financial transactions.
 */
export async function sendUserNotification(
  input: SendUserNotificationInput,
  options: NotificationOptions = {},
): Promise<NotificationResult> {
  const db = options.db ?? getDb();
  const [user] = await db
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, input.userId))
    .limit(1);
  if (!user?.email) {
    return { status: "no_recipient", eventKey: input.eventKey };
  }

  const subject = maskSensitiveText(input.subject).slice(0, 200);
  const [claimed] = await db
    .insert(schema.notifications)
    .values({
      userId: input.userId,
      eventKey: input.eventKey,
      type: input.type,
      channel: "email",
      recipient: user.email,
      subject,
      status: "queued",
    })
    .onConflictDoNothing({ target: schema.notifications.eventKey })
    .returning({ id: schema.notifications.id });
  if (!claimed) {
    return { status: "duplicate", eventKey: input.eventKey };
  }

  const notificationId = claimed.id;

  if (input.preference) {
    const enabled = await isPreferenceEnabled(db, input.userId, input.preference);
    if (!enabled) {
      await db
        .update(schema.notifications)
        .set({ status: "skipped", error: "preference_disabled" })
        .where(eq(schema.notifications.id, notificationId));
      return {
        status: "skipped",
        eventKey: input.eventKey,
        notificationId,
      };
    }
  }

  if (isTestRuntimeWithoutMailCapture()) {
    // Unit tests that do not install a mail capture must never contact a
    // real SMTP server. Events are still recorded as deduplicated/skipped.
    await db
      .update(schema.notifications)
      .set({ status: "skipped", error: "mail_capture_not_installed" })
      .where(eq(schema.notifications.id, notificationId));
    return {
      status: "skipped",
      eventKey: input.eventKey,
      notificationId,
    };
  }

  try {
    const delivery = await sendMail({
      to: user.email,
      subject: input.subject,
      text: input.text,
      html: input.html,
    });
    await db
      .update(schema.notifications)
      .set({
        status: "sent",
        providerMessageId: delivery.messageId || null,
        error: null,
        sentAt: new Date(),
      })
      .where(eq(schema.notifications.id, notificationId));
    return {
      status: "sent",
      eventKey: input.eventKey,
      notificationId,
      messageId: delivery.messageId,
    };
  } catch (error) {
    const message = maskSensitiveText(
      error instanceof Error ? error.message : "Email delivery failed.",
    ).slice(0, 500);
    try {
      await db
        .update(schema.notifications)
        .set({ status: "failed", error: message })
        .where(eq(schema.notifications.id, notificationId));
    } catch {
      // Best-effort bookkeeping only.
    }
    return {
      status: "failed",
      eventKey: input.eventKey,
      notificationId,
    };
  }
}

async function safeNotification(
  fn: () => Promise<NotificationResult | null>,
): Promise<NotificationResult | null> {
  try {
    return await fn();
  } catch {
    // Notifications are best-effort side effects and must never fail the
    // underlying financial, identity or account operation.
    return null;
  }
}

const KYC_RESULT_COPY: Record<
  KycResultNotificationStatus,
  { subject: string; body: string; path: string; linkLabel: string }
> = {
  approved: {
    subject: "Your PaySplit identity verification was approved",
    body: "Your identity verification was approved. Your salary account, savings wallets, beneficiaries and split rules are now unlocked.",
    path: "/dashboard",
    linkLabel: "Open your dashboard",
  },
  rejected: {
    subject: "Your PaySplit identity verification was not approved",
    body: "Your identity verification was not approved. Review the decision in PaySplit and start a new verification if you are eligible to try again.",
    path: "/onboarding/identity",
    linkLabel: "Review your verification",
  },
  action_required: {
    subject: "Action needed to finish your PaySplit verification",
    body: "Your identity verification needs another step before it can be completed. Sign in to see what is needed and continue.",
    path: "/onboarding/identity",
    linkLabel: "Continue verification",
  },
  reverification_required: {
    subject: "Please re-verify your PaySplit identity",
    body: "Your identity verification needs to be repeated before restricted money features can be used. Sign in to start re-verification.",
    path: "/onboarding/identity",
    linkLabel: "Start re-verification",
  },
};

export function notifyKycResult(input: {
  userId: string;
  verificationId: string;
  status: KycResultNotificationStatus;
}): Promise<NotificationResult | null> {
  return safeNotification(async () => {
    const copy = KYC_RESULT_COPY[input.status];
    return sendUserNotification({
      userId: input.userId,
      eventKey: `kyc_result:${input.verificationId}:${input.status}`,
      type: "kyc_result",
      subject: copy.subject,
      text: `${copy.body}\n\n${copy.linkLabel}: ${env.APP_URL}${copy.path}\n\nThis is an automated PaySplit email. Never share your password or verification codes.`,
      html: renderHtml({
        heading: copy.subject,
        lines: [copy.body],
        linkPath: copy.path,
        linkLabel: copy.linkLabel,
      }),
    });
  });
}

export function notifySalaryReceived(input: {
  userId: string;
  salaryPaymentId: string;
}): Promise<NotificationResult | null> {
  return safeNotification(async () => {
    const db = getDb();
    const [payment] = await db
      .select({
        id: schema.salaryPayments.id,
        userId: schema.salaryPayments.userId,
        amountMinor: schema.salaryPayments.amountMinor,
        currency: schema.salaryPayments.currency,
        status: schema.salaryPayments.status,
      })
      .from(schema.salaryPayments)
      .where(
        and(
          eq(schema.salaryPayments.id, input.salaryPaymentId),
          eq(schema.salaryPayments.userId, input.userId),
        ),
      )
      .limit(1);
    if (!payment || payment.status !== "confirmed") return null;

    const amount = formatMinorUnits(payment.amountMinor, payment.currency);
    const subject = `Salary received: ${amount}`;
    const body = `Your salary credit of ${amount} has been confirmed and added to your PaySplit salary account. Your active split rules, if any, run from this confirmed credit.`;
    return sendUserNotification({
      userId: payment.userId,
      eventKey: `salary_received:${payment.id}`,
      type: "salary_received",
      subject,
      text: `${body}\n\nView your dashboard: ${env.APP_URL}/dashboard`,
      html: renderHtml({
        heading: subject,
        lines: [body],
        linkPath: "/dashboard",
        linkLabel: "Open your dashboard",
      }),
      preference: "notifySalaryReceived",
    });
  });
}

const SPLIT_STATUS_LABELS: Record<string, string> = {
  successful: "completed",
  partially_completed: "partially completed",
  failed: "failed",
};

export function notifySplitSummary(input: {
  userId: string;
  executionId: string;
}): Promise<NotificationResult | null> {
  return safeNotification(async () => {
    const db = getDb();
    const [execution] = await db
      .select()
      .from(schema.splitExecutions)
      .where(
        and(
          eq(schema.splitExecutions.id, input.executionId),
          eq(schema.splitExecutions.userId, input.userId),
        ),
      )
      .limit(1);
    if (!execution) return null;
    if (!TERMINAL_EXECUTION_STATUSES.has(execution.status)) return null;

    const label = SPLIT_STATUS_LABELS[execution.status] ?? execution.status;
    const base = formatMinorUnits(execution.sourceAmountMinor, execution.currency);
    const wallets = formatMinorUnits(
      execution.allocatedWalletMinor,
      execution.currency,
    );
    const beneficiaries = formatMinorUnits(
      execution.allocatedBeneficiaryMinor,
      execution.currency,
    );
    const skipped = formatMinorUnits(execution.skippedMinor, execution.currency);
    const remainder = formatMinorUnits(
      execution.remainderMinor,
      execution.currency,
    );
    const subject = `PaySplit split summary: ${label}`;
    const lines = [
      `Your split run for ${base} is ${label}.`,
      `Allocated to wallets: ${wallets}`,
      `Allocated to beneficiaries: ${beneficiaries}`,
      `Skipped rules: ${skipped}`,
      `Remaining in your salary account: ${remainder}`,
    ];
    return sendUserNotification({
      userId: execution.userId,
      eventKey: `split_summary:${execution.id}`,
      type: "split_summary",
      subject,
      text: `${lines.join("\n")}\n\nView the breakdown: ${env.APP_URL}/split/history/${execution.id}`,
      html: renderHtml({
        heading: subject,
        lines,
        linkPath: `/split/history/${execution.id}`,
        linkLabel: "View the split breakdown",
      }),
      preference: "notifySplitSummary",
    });
  });
}

export function notifyTransferOutcome(input: {
  userId: string;
  transferId: string;
  outcome: "succeeded" | "failed" | "reversed";
}): Promise<NotificationResult | null> {
  return safeNotification(async () => {
    const db = getDb();
    const [transfer] = await db
      .select()
      .from(schema.transfers)
      .where(
        and(
          eq(schema.transfers.id, input.transferId),
          eq(schema.transfers.userId, input.userId),
        ),
      )
      .limit(1);
    if (!transfer) return null;

    const amount = formatMinorUnits(transfer.amountMinor, transfer.currency);
    const beneficiary = transfer.accountName?.trim() || "your beneficiary";
    const maskedAccount = transfer.accountNumberMasked || "••••";
    const reference = transfer.providerReference;

    if (input.outcome === "succeeded") {
      const subject = `Receipt: ${amount} sent to ${beneficiary}`;
      const lines = [
        `Your transfer of ${amount} to ${beneficiary} (${maskedAccount}) was successful.`,
        `Reference: ${reference}`,
        "You can view and download the receipt from your transaction history.",
      ];
      return sendUserNotification({
        userId: transfer.userId,
        eventKey: `transfer_receipt:${transfer.id}`,
        type: "transfer_receipt",
        subject,
        text: `${lines.join("\n")}\n\nView your transactions: ${env.APP_URL}/transactions`,
        html: renderHtml({
          heading: subject,
          lines,
          linkPath: "/transactions",
          linkLabel: "View your transactions",
        }),
        preference: "notifyReceipts",
      });
    }

    const failed = input.outcome === "failed";
    const subject = failed
      ? `Transfer failed: ${amount} to ${beneficiary}`
      : `Transfer reversed: ${amount} to ${beneficiary}`;
    const lines = [
      failed
        ? `Your transfer of ${amount} to ${beneficiary} (${maskedAccount}) could not be completed. Any held funds have been released back to your salary account.`
        : `Your transfer of ${amount} to ${beneficiary} (${maskedAccount}) was reversed. The funds have been returned to your salary account.`,
      `Reference: ${reference}`,
      "Review the transfer status in your transaction history.",
    ];
    return sendUserNotification({
      userId: transfer.userId,
      eventKey: `transfer_alert:${transfer.id}:${input.outcome}`,
      type: "transfer_failed",
      subject,
      text: `${lines.join("\n")}\n\nView your transactions: ${env.APP_URL}/transactions`,
      html: renderHtml({
        heading: subject,
        lines,
        linkPath: "/transactions",
        linkLabel: "View your transactions",
      }),
    });
  });
}

/**
 * Send a split summary if the execution is in a terminal state. Safe to call
 * after every split, transfer webhook and reconciliation pass; the event key
 * deduplicates repeated calls.
 */
export async function notifySplitSummaryForExecution(
  executionId: string,
): Promise<NotificationResult | null> {
  return safeNotification(async () => {
    const db = getDb();
    const [execution] = await db
      .select({
        id: schema.splitExecutions.id,
        userId: schema.splitExecutions.userId,
        status: schema.splitExecutions.status,
      })
      .from(schema.splitExecutions)
      .where(eq(schema.splitExecutions.id, executionId))
      .limit(1);
    if (!execution) return null;
    if (!TERMINAL_EXECUTION_STATUSES.has(execution.status)) return null;
    return notifySplitSummary({
      userId: execution.userId,
      executionId: execution.id,
    });
  });
}

/**
 * Dispatch the user emails associated with a terminal transfer status and
 * re-check the linked split execution for a completed summary. Must be called
 * after the transfer transaction has committed.
 */
export async function notifyTransferStateChange(
  transferId: string,
): Promise<void> {
  await safeNotification(async () => {
    const db = getDb();
    const [transfer] = await db
      .select({
        id: schema.transfers.id,
        userId: schema.transfers.userId,
        allocationId: schema.transfers.allocationId,
        status: schema.transfers.status,
      })
      .from(schema.transfers)
      .where(eq(schema.transfers.id, transferId))
      .limit(1);
    if (!transfer) return null;

    if (
      transfer.status === "succeeded" ||
      transfer.status === "failed" ||
      transfer.status === "reversed"
    ) {
      await notifyTransferOutcome({
        userId: transfer.userId,
        transferId: transfer.id,
        outcome: transfer.status,
      });
    }

    const [allocation] = await db
      .select({ executionId: schema.splitAllocations.executionId })
      .from(schema.splitAllocations)
      .where(eq(schema.splitAllocations.id, transfer.allocationId))
      .limit(1);
    if (allocation) {
      await notifySplitSummaryForExecution(allocation.executionId);
    }
    return null;
  });
}
