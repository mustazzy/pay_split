import { setMailSender, type MailMessage } from "@/lib/mailer";

export interface CapturedMail extends MailMessage {
  messageId: string;
}

/**
 * Replace the SMTP sender with an in-memory capture for tests.
 * Returns the array that subsequent sendMail calls append to.
 */
export function captureMail(): CapturedMail[] {
  const messages: CapturedMail[] = [];
  setMailSender(async (message) => {
    const messageId = `test-mail-${messages.length + 1}`;
    messages.push({ ...message, messageId });
    return { messageId };
  });
  return messages;
}

export function restoreMailSender(): void {
  setMailSender(null);
}
