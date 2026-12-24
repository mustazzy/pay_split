import "dotenv/config";
import { chromium } from "@playwright/test";

const BASE = process.env.SMOKE_BASE_URL ?? "https://paysplit-ten.vercel.app";
const CUSTOMER_EMAIL = process.env.DEMO_CUSTOMER_EMAIL ?? "demo@paysplit.test";
const CUSTOMER_PASSWORD = process.env.DEMO_CUSTOMER_PASSWORD ?? "DemoPass123!";
const ADMIN_EMAIL = process.env.ADMIN_SEED_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_SEED_PASSWORD;

if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  throw new Error("ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD are required.");
}

const results = [];
const errors = [];

function record(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function main() {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));

  // 1. Health + security headers
  const health = await page.request.get("/api/health");
  const healthJson = await health.json().catch(() => ({}));
  record(
    "GET /api/health",
    health.ok() && healthJson.status === "ok",
    `status ${health.status()}`,
  );
  const headerNames = (await health.headersArray()).map((h) => h.name.toLowerCase());
  record(
    "security headers",
    ["content-security-policy", "x-frame-options", "x-content-type-options"].every(
      (name) => headerNames.includes(name),
    ),
  );

  // 2. Customer sign in and page loads
  await page.goto("/sign-in");
  await page.locator("#email").fill(CUSTOMER_EMAIL);
  await page.locator("#password").fill(CUSTOMER_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
  await page
    .getByRole("heading", { name: /welcome, ada/i })
    .waitFor({ timeout: 90_000 });
  record("customer sign in → dashboard", true);

  for (const [path, label] of [
    ["/wallets", "wallets"],
    ["/beneficiaries", "beneficiaries"],
    ["/split", "split rules"],
    ["/split/history", "split history"],
    ["/transactions", "transactions"],
    ["/settings", "settings"],
  ]) {
    const response = await page.goto(path, { waitUntil: "domcontentloaded" });
    const ok = (response?.status() ?? 0) < 400;
    record(`customer page ${label}`, ok, `status ${response?.status()}`);
  }

  // 3. Admin sign in
  const adminPage = await context.newPage();
  adminPage.on("console", (message) => {
    if (message.type() === "error") errors.push(`admin console: ${message.text()}`);
  });
  adminPage.on("pageerror", (error) =>
    errors.push(`admin pageerror: ${error.message}`),
  );
  await adminPage.goto("/admin/sign-in");
  await adminPage.locator("#email").fill(ADMIN_EMAIL);
  await adminPage.locator("#password").fill(ADMIN_PASSWORD);
  await adminPage.getByRole("button", { name: "Sign in to admin" }).click();
  await adminPage.waitForURL(/\/admin$/, { timeout: 60_000 });
  await adminPage
    .getByRole("heading", { name: /welcome back/i })
    .waitFor({ timeout: 60_000 });
  record("admin sign in → overview", true);

  const usersPage = await adminPage.goto("/admin/users", {
    waitUntil: "domcontentloaded",
  });
  record("admin page users", (usersPage?.status() ?? 0) < 400);

  // 4. Admin test pay-in
  await adminPage.goto("/admin/payin");
  await adminPage.locator("#q").fill(CUSTOMER_EMAIL);
  await adminPage.getByRole("button", { name: "Search" }).click();
  await adminPage.getByText("Ada Demo").waitFor({ timeout: 30_000 }).catch(() => {});
  const selectLink = adminPage.getByRole("link", { name: "Select" }).first();
  await selectLink.waitFor({ timeout: 30_000 });
  await selectLink.click();
  await adminPage.locator("#previewAmount").fill("5000");
  await adminPage.getByRole("button", { name: "Preview split" }).click();
  await adminPage
    .getByRole("region", { name: "Preview the split" })
    .getByText("Allocated", { exact: true })
    .waitFor({ timeout: 30_000 });
  await adminPage.locator("#amount").fill("5000");
  await adminPage.getByRole("button", { name: "Submit test pay-in" }).click();
  await adminPage.waitForURL(/\/admin\/runs\/[0-9a-f-]+$/, { timeout: 60_000 });
  await adminPage
    .getByRole("heading", { name: "Admin pay-in breakdown" })
    .waitFor({ timeout: 60_000 });
  record("admin test pay-in → split result", true);

  // 5. Runs history + transactions
  const runsPage = await adminPage.goto("/admin/runs", {
    waitUntil: "domcontentloaded",
  });
  record("admin page runs", (runsPage?.status() ?? 0) < 400);
  const txPage = await adminPage.goto("/admin/transactions", {
    waitUntil: "domcontentloaded",
  });
  record("admin page transactions", (txPage?.status() ?? 0) < 400);

  // 6. Customer split history + transactions after the pay-in
  await page.goto("/split/history");
  await page
    .getByRole("heading", { name: "Split history", exact: true })
    .waitFor({ timeout: 30_000 });
  const historyText = await page.locator("body").innerText();
  record("split history shows a manual/test split", /Manual|Run now|Admin/i.test(historyText));

  await page.goto("/transactions");
  await page
    .getByRole("heading", { name: "Transaction history", exact: true })
    .waitFor({ timeout: 30_000 });
  const transactionsText = await page.locator("body").innerText();
  record("transactions show salary activity", /Salary/i.test(transactionsText));

  const relevantErrors = errors.filter(
    (message) =>
      !message.includes("401") &&
      !message.includes("Failed to load resource") &&
      !message.includes("favicon"),
  );
  record(
    "browser console clean",
    relevantErrors.length === 0,
    relevantErrors.slice(0, 3).join(" | "),
  );

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
