import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { createHmac, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  E2E_APP_URL,
  E2E_CONTROL_URL,
  E2E_CRON_SECRET,
  E2E_WEBHOOK_SECRET,
} from "./constants";

export const SCREENSHOT_DIR = path.join(
  process.cwd(),
  "test-results",
  "screenshots",
);

export function makeRunId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function uniqueEmail(runId: string): string {
  return `ada.${runId}@example.test`;
}

// A valid 1x1 transparent PNG, used as the stub liveness selfie upload.
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

export function selfiePngBuffer(): Buffer {
  return Buffer.from(PNG_BASE64, "base64");
}

export interface ApiEnvelope<T> {
  data: T;
}

export async function apiData<T>(
  page: Page,
  routePath: string,
  init?: Parameters<APIRequestContext["fetch"]>[1],
): Promise<T> {
  const response = await page.request.fetch(`${E2E_APP_URL}${routePath}`, init);
  if (!response.ok()) {
    throw new Error(
      `API ${routePath} failed with ${response.status()}: ${await response.text()}`,
    );
  }
  const body = (await response.json()) as ApiEnvelope<T>;
  return body.data;
}

export async function controlJson<T>(
  controlPath: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(`${E2E_CONTROL_URL}${controlPath}`, init);
  if (!response.ok) {
    throw new Error(
      `Control ${controlPath} failed with ${response.status}: ${await response.text()}`,
    );
  }
  return (await response.json()) as T;
}

export interface CapturedMail {
  id: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  receivedAt: string;
}

export async function getMailFor(
  email: string,
): Promise<CapturedMail[]> {
  const result = await controlJson<{ messages: CapturedMail[] }>(
    `/__test/mail?to=${encodeURIComponent(email)}`,
  );
  return result.messages.filter((message) =>
    message.to.toLowerCase().includes(email.toLowerCase()),
  );
}

export async function waitForMailFor(
  email: string,
  predicate: (mail: CapturedMail) => boolean = () => true,
  timeoutMs = 20_000,
): Promise<CapturedMail> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const matches = (await getMailFor(email)).filter(predicate);
    const latest = matches.at(-1);
    if (latest) return latest;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for captured mail to ${email}`);
}

export function extractVerificationLink(mail: CapturedMail): string {
  const candidateText = [mail.text, mail.html]
    .join("\n")
    .replace(/&amp;/g, "&");
  const match = candidateText.match(
    /https?:\/\/[^\s"'<>]+\/api\/auth\/verify-email\?[^\s"'<>]+/,
  );
  if (!match) {
    throw new Error("Verification link not found in captured mail");
  }
  return match[0].replace(/[).,;]+$/, "");
}

export async function waitFor<T>(
  label: string,
  check: () => Promise<T | null | undefined | false>,
  timeoutMs = 45_000,
  intervalMs = 400,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(
    `Timed out waiting for ${label}${
      lastError instanceof Error ? `: ${lastError.message}` : ""
    }`,
  );
}

export interface HePaidWebhookEnvelope {
  id: string;
  type: string;
  createdAt: string;
  mode: "Test" | "Live";
  data: unknown;
}

export async function sendSignedWebhook(
  type: string,
  data: unknown,
  eventId = `evt-${randomUUID()}`,
): Promise<{ data: { received: boolean; duplicate?: boolean } }> {
  const event: HePaidWebhookEnvelope = {
    id: eventId,
    type,
    createdAt: new Date().toISOString(),
    mode: "Test",
    data,
  };
  const rawBody = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", E2E_WEBHOOK_SECRET)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");
  const response = await fetch(`${E2E_APP_URL}/api/webhooks/hepaid`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "HePaid-Signature": `t=${timestamp},v1=${signature}`,
      "hepaid-event-id": event.id,
      "hepaid-event-type": event.type,
    },
    body: rawBody,
  });
  if (!response.ok) {
    throw new Error(
      `Webhook ${type} failed with ${response.status}: ${await response.text()}`,
    );
  }
  return (await response.json()) as {
    data: { received: boolean; duplicate?: boolean };
  };
}

export async function runCronJobs(): Promise<void> {
  const response = await fetch(`${E2E_APP_URL}/api/cron/jobs`, {
    headers: { Authorization: `Bearer ${E2E_CRON_SECRET}` },
  });
  if (!response.ok) {
    throw new Error(
      `Cron jobs failed with ${response.status}: ${await response.text()}`,
    );
  }
}

export interface MockProviderAccount {
  id: string;
  reference: string;
  accountName: string | null;
  accounts: Array<{
    bankCode: string;
    bankName: string;
    accountNumber: string;
    accountName: string | null;
  }>;
}

export interface MockProviderTransfer {
  id: string;
  reference: string;
  status: string;
  amount: number;
  currency: string;
  narration: string;
  recipient: {
    bankCode: string;
    bankName: string | null;
    accountNumber: string;
    accountName: string;
  };
}

export async function getProviderAccounts(
  accountNumber?: string,
): Promise<MockProviderAccount[]> {
  const query = accountNumber
    ? `?accountNumber=${encodeURIComponent(accountNumber)}`
    : "";
  const result = await controlJson<{ accounts: MockProviderAccount[] }>(
    `/__test/provider/accounts${query}`,
  );
  return result.accounts;
}

export async function getProviderTransfers(): Promise<MockProviderTransfer[]> {
  const result = await controlJson<{ transfers: MockProviderTransfer[] }>(
    "/__test/provider/transfers",
  );
  return result.transfers;
}

export async function creditSalaryAndProcess(input: {
  virtualAccountReference: string;
  amountMinor: number;
  reference: string;
}): Promise<{
  transaction: { id: string; reference: string };
  virtualAccount: { id: string; reference: string };
}> {
  const result = await controlJson<{
    transaction: { id: string; reference: string };
    virtualAccount: { id: string; reference: string };
  }>("/__test/provider/salary-credit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      virtualAccountReference: input.virtualAccountReference,
      amount: input.amountMinor,
      reference: input.reference,
    }),
  });
  await sendSignedWebhook("virtual_account.credited", result);
  await runCronJobs();
  return result;
}

export async function setTransferStatusAndProcess(
  reference: string,
  status: "Succeeded" | "Failed" | "Reversed",
): Promise<MockProviderTransfer> {
  const result = await controlJson<{ transfer: MockProviderTransfer }>(
    `/__test/provider/transfers/${encodeURIComponent(reference)}/status`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status }),
    },
  );
  const eventType =
    status === "Succeeded"
      ? "transfer.succeeded"
      : status === "Failed"
        ? "transfer.failed"
        : "transfer.reversed";
  await sendSignedWebhook(eventType, result.transfer);
  await runCronJobs();
  return result.transfer;
}

export async function takeScreenshot(
  page: Page,
  name: string,
): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForLoadState("networkidle");
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, `${name}.png`),
    fullPage: true,
    caret: "initial",
  });
}

export interface AccessibilityAuditResult {
  labelIssues: string[];
  unnamedControls: string[];
  horizontalOverflowPx: number;
}

export async function auditPageAccessibility(
  page: Page,
): Promise<AccessibilityAuditResult> {
  return page.evaluate(() => {
    const isVisible = (element: Element) => {
      const style = window.getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") {
        return false;
      }
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const labelIssues: string[] = [];
    const controls = Array.from(
      document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        "input, select, textarea",
      ),
    );
    const labels = Array.from(document.querySelectorAll("label"));

    for (const control of controls) {
      if (control.type === "hidden") continue;
      if (!isVisible(control)) continue;
      const ariaLabel =
        control.getAttribute("aria-label")?.trim() ||
        control.getAttribute("aria-labelledby")?.trim();
      const hasForLabel = control.id
        ? labels.some((label) => label.htmlFor === control.id)
        : false;
      const wrappingLabel = Boolean(control.closest("label"));
      if (!ariaLabel && !hasForLabel && !wrappingLabel) {
        labelIssues.push(
          `${control.tagName.toLowerCase()}${
            control.id ? `#${control.id}` : ""
          }[type=${control.getAttribute("type") ?? ""}]`,
        );
      }
    }

    const unnamedControls: string[] = [];
    const interactive = Array.from(
      document.querySelectorAll<HTMLElement>("button, a[href], [role='button']"),
    );
    for (const element of interactive) {
      if (!isVisible(element)) continue;
      const name = (
        element.getAttribute("aria-label") ??
        element.getAttribute("aria-labelledby") ??
        element.textContent ??
        ""
      ).trim();
      if (!name) {
        unnamedControls.push(element.outerHTML.slice(0, 100));
      }
    }

    return {
      labelIssues,
      unnamedControls,
      horizontalOverflowPx:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    };
  });
}

export async function expectAccessiblePage(page: Page): Promise<void> {
  const audit = await auditPageAccessibility(page);
  expect(audit.labelIssues, "form controls should have labels").toEqual([]);
  expect(
    audit.unnamedControls,
    "buttons and links should have accessible names",
  ).toEqual([]);
  expect(
    audit.horizontalOverflowPx,
    "page should not overflow horizontally",
  ).toBeLessThanOrEqual(1);
}

export function attachErrorCollectors(page: Page): {
  consoleErrors: string[];
  pageErrors: string[];
} {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });
  return { consoleErrors, pageErrors };
}

export function expectCleanErrors(
  errors: { consoleErrors: string[]; pageErrors: string[] },
  allowedConsoleSubstrings: string[] = [],
): void {
  const unexpectedConsole = errors.consoleErrors.filter(
    (message) =>
      !allowedConsoleSubstrings.some((allowed) => message.includes(allowed)),
  );
  expect(unexpectedConsole, "console errors").toEqual([]);
  expect(errors.pageErrors, "page errors").toEqual([]);
}

export async function startDownload(
  page: Page,
  action: () => Promise<void>,
): Promise<{ filename: string; size: number }> {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    action(),
  ]);
  const filePath = await download.path();
  expect(filePath, "download should be saved to a temporary path").toBeTruthy();
  const stat = await fs.stat(filePath as string);
  expect(stat.size, "downloaded file should not be empty").toBeGreaterThan(0);
  return {
    filename: download.suggestedFilename(),
    size: stat.size,
  };
}

export async function expectFieldErrorWiring(
  page: Page,
  inputId: string,
  expectedMessage?: string,
): Promise<void> {
  const input = page.locator(`#${inputId}`);
  await expect(input).toHaveAttribute("aria-invalid", "true");
  const describedBy = await input.getAttribute("aria-describedby");
  expect(describedBy).toContain(`${inputId}-error`);
  const error = page.locator(`#${inputId}-error`);
  await expect(error).toBeVisible();
  if (expectedMessage) {
    await expect(error).toContainText(expectedMessage);
  }
}

export function splitRulesCard(page: Page, name: string) {
  return page
    .locator("article")
    .filter({ has: page.getByRole("heading", { name, exact: true }) });
}
