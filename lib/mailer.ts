import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "@/lib/env";
import { maskSensitiveText } from "@/lib/security/masking";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export type MailSender = (
  message: MailMessage,
) => Promise<{ messageId: string }>;

let overrideSender: MailSender | null = null;

/**
 * Test seam: tests may stub the SMTP provider client (ground rule: real
 * providers in sandboxes, provider clients may be stubbed in tests). Pass
 * null to restore the real ZeptoMail transport.
 */
export function setMailSender(sender: MailSender | null): void {
  overrideSender = sender;
}

/** True while a test seam (for example the in-memory mail capture) is active. */
export function hasMailSenderOverride(): boolean {
  return overrideSender !== null;
}

let cachedTransporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
      },
    });
  }
  return cachedTransporter;
}

function sanitizeOutgoingMessage(message: MailMessage): MailMessage {
  return {
    to: message.to,
    subject: maskSensitiveText(message.subject),
    text: maskSensitiveText(message.text),
    ...(message.html !== undefined
      ? { html: maskSensitiveText(message.html) }
      : {}),
  };
}

export async function sendMail(
  message: MailMessage,
): Promise<{ messageId: string }> {
  const safeMessage = sanitizeOutgoingMessage(message);
  if (overrideSender) {
    return overrideSender(safeMessage);
  }
  const info = await getTransporter().sendMail({
    from: env.MAIL_FROM,
    to: safeMessage.to,
    subject: safeMessage.subject,
    text: safeMessage.text,
    html: safeMessage.html,
  });
  return { messageId: String(info.messageId ?? "") };
}
