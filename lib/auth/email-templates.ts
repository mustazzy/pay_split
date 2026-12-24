export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function layout(firstName: string, bodyHtml: string): string {
  return [
    '<div style="font-family: -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica, Arial, sans-serif; font-size: 15px; line-height: 1.6; color: #111827; max-width: 560px; margin: 0 auto; padding: 24px;">',
    `<p>Hi ${escapeHtml(firstName)},</p>`,
    bodyHtml,
    '<p style="margin-top: 28px; color: #6b7280;">The PaySplit team</p>',
    "</div>",
  ].join("");
}

function button(url: string, label: string): string {
  return `<p style="margin: 20px 0;"><a href="${escapeHtml(url)}" style="display: inline-block; background: #111827; color: #ffffff; text-decoration: none; padding: 10px 18px; border-radius: 8px;">${escapeHtml(label)}</a></p><p style="font-size: 13px; color: #6b7280; word-break: break-all;">Or open this link: ${escapeHtml(url)}</p>`;
}

export function verificationEmail(input: {
  firstName: string;
  url: string;
}): EmailContent {
  const firstName = input.firstName || "there";
  return {
    subject: "Verify your PaySplit email",
    text: [
      `Hi ${firstName},`,
      "",
      "Welcome to PaySplit. Verify your email address to finish setting up your account:",
      "",
      input.url,
      "",
      "This link expires in 1 hour. If you did not create a PaySplit account, you can ignore this email.",
      "",
      "The PaySplit team",
    ].join("\n"),
    html: layout(
      firstName,
      `<p>Welcome to PaySplit. Verify your email address to finish setting up your account.</p>${button(input.url, "Verify email")}<p>This link expires in 1 hour. If you did not create a PaySplit account, you can ignore this email.</p>`,
    ),
  };
}

export function passwordResetEmail(input: {
  firstName: string;
  url: string;
}): EmailContent {
  const firstName = input.firstName || "there";
  return {
    subject: "Reset your PaySplit password",
    text: [
      `Hi ${firstName},`,
      "",
      "We received a request to reset your PaySplit password. Use the link below to choose a new password:",
      "",
      input.url,
      "",
      "This link expires in 1 hour. If you did not request a password reset, you can ignore this email. Your password will not change.",
      "",
      "The PaySplit team",
    ].join("\n"),
    html: layout(
      firstName,
      `<p>We received a request to reset your PaySplit password. Use the link below to choose a new password:</p>${button(input.url, "Reset password")}<p>This link expires in 1 hour. If you did not request a password reset, you can ignore this email. Your password will not change.</p>`,
    ),
  };
}
