import {
  expect,
  test,
  request as playwrightRequest,
  type APIRequestContext,
} from "@playwright/test";
import { E2E_APP_URL, E2E_PASSWORD } from "./constants";
import {
  attachErrorCollectors,
  expectAccessiblePage,
  expectCleanErrors,
  extractVerificationLink,
  makeRunId,
  selfiePngBuffer,
  takeScreenshot,
  uniqueEmail,
  waitForMailFor,
} from "./helpers";

const runId = makeRunId();
const customerEmail = uniqueEmail(runId);
const customerPassword = E2E_PASSWORD;
const adminEmail = "admin-e2e@example.test";
const adminPassword = "Password123!";

async function signInCustomer(api: APIRequestContext) {
  const register = await api.post("/api/v1/auth/register", {
    data: {
      firstName: "Ada",
      lastName: "Lovelace",
      email: customerEmail,
      password: customerPassword,
      confirmPassword: customerPassword,
    },
  });
  expect(register.status()).toBe(200);

  const mail = await waitForMailFor(customerEmail, (message) =>
    /verify|confirm|activate/i.test(message.subject),
  );
  const verify = await api.get(extractVerificationLink(mail));
  expect(verify.ok()).toBe(true);

  const signIn = await api.post("/api/auth/sign-in/email", {
    data: { email: customerEmail, password: customerPassword },
  });
  expect(signIn.ok()).toBe(true);
}

async function onboardCustomer(api: APIRequestContext) {
  const profile = await api.patch("/api/v1/profile", {
    data: { countryCode: "NG", phone: "8012345678", expectedSalaryDay: 25 },
  });
  expect(profile.ok()).toBe(true);

  const start = await api.post("/api/v1/kyc/start", {
    data: { idType: "bvn", identifier: "70123456789" },
  });
  expect(start.ok()).toBe(true);
  const startBody = (await start.json()) as {
    data: { verification: { id: string } };
  };
  const verificationId = startBody.data.verification.id;

  const code = await api.post(`/api/v1/kyc/${verificationId}/code`, {
    data: { code: "1234" },
  });
  expect(code.ok()).toBe(true);

  const liveness = await api.post(`/api/v1/kyc/${verificationId}/liveness`, {
    data: {
      image: `data:image/png;base64,${selfiePngBuffer().toString("base64")}`,
    },
  });
  expect(liveness.ok()).toBe(true);

  const salaryAccount = await api.post("/api/v1/salary-account");
  expect(salaryAccount.ok()).toBe(true);

  const wallet = await api.post("/api/v1/wallets", {
    data: { name: "Rent savings", category: "rent" },
  });
  expect(wallet.status()).toBe(201);
  const walletBody = (await wallet.json()) as {
    data: { wallet: { id: string } };
  };

  const rule = await api.post("/api/v1/split-rules", {
    data: {
      name: "Rent rule",
      destinationType: "wallet",
      destinationId: walletBody.data.wallet.id,
      method: "fixed",
      value: 100000,
      priority: 1,
    },
  });
  expect(rule.status()).toBe(201);
  const ruleBody = (await rule.json()) as { data: { rule: { id: string } } };

  const activate = await api.post(
    `/api/v1/split-rules/${ruleBody.data.rule.id}/activate`,
    { data: { confirm: true } },
  );
  expect(activate.ok()).toBe(true);
}

test.describe.serial("admin journey", () => {
  test.beforeAll(async () => {
    const api = await playwrightRequest.newContext({
      baseURL: E2E_APP_URL,
    });
    try {
      await signInCustomer(api);
      await onboardCustomer(api);
    } finally {
      await api.dispose();
    }
  });

  test("signs in to the admin console and shows platform totals", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await page.goto("/admin/sign-in");
    await expectAccessiblePage(page);
    await expect(
      page.getByRole("heading", { name: "Admin sign in" }),
    ).toBeVisible();

    await page.locator("#email").fill(customerEmail);
    await page.locator("#password").fill(customerPassword);
    await page.getByRole("button", { name: "Sign in to admin" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "don't match an admin account" }),
    ).toBeVisible();

    await page.locator("#email").fill(adminEmail);
    await page.locator("#password").fill(adminPassword);
    await page.getByRole("button", { name: "Sign in to admin" }).click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(
      page.getByRole("heading", { name: /Welcome back/i }),
    ).toBeVisible();
    await expect(page.getByText("Registered users")).toBeVisible();
    await expect(page.getByText("Confirmed salary paid")).toBeVisible();
    await expectAccessiblePage(page);
    await takeScreenshot(page, "30-admin-overview");
    expectCleanErrors(errors, ["401 (Unauthorized)"]);
  });

  test("finds the customer, shows eligibility and opens user detail", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await signInAdmin(page);

    await page.goto("/admin/users");
    await page.locator("#q").fill(customerEmail);
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByText("Ada Lovelace")).toBeVisible();
    await expect(page.getByText("Eligible", { exact: true })).toBeVisible();

    await page.getByRole("link", { name: "Ada Lovelace" }).click();
    await expect(
      page.getByRole("heading", { name: "Ada Lovelace" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Start a test pay-in" }),
    ).toBeVisible();
    await expect(page.getByText("Moniepoint Microfinance Bank")).toBeVisible();
    await expect(page.getByText("Rent rule")).toBeVisible();
    await expectAccessiblePage(page);
    await takeScreenshot(page, "31-admin-user-detail");
    expectCleanErrors(errors);
  });

  test("runs a test pay-in and shows the split result", async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await signInAdmin(page);

    await page.goto("/admin/payin");
    await page.locator("#q").fill(customerEmail);
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByText("Ada Lovelace")).toBeVisible();
    await page.getByRole("link", { name: "Select" }).click();

    await expect(
      page.getByRole("heading", { name: "Ada Lovelace" }),
    ).toBeVisible();
    await expect(page.getByText("Rent rule")).toBeVisible();
    await expect(page.getByText("Active split rules")).toBeVisible();

    await page.locator("#previewAmount").fill("5000");
    await page.getByRole("button", { name: "Preview split" }).click();
    await expect(
      page
        .getByRole("region", { name: "Preview the split" })
        .getByText("Allocated", { exact: true }),
    ).toBeVisible();

    await page.locator("#amount").fill("5000");
    await page.getByRole("button", { name: "Submit test pay-in" }).click();

    await expect(page).toHaveURL(/\/admin\/runs\/[0-9a-f-]+$/);
    await expect(page.getByText("Test activity", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Admin pay-in breakdown" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Admin pay-in breakdown" })
        .getByText("Rent rule"),
    ).toBeVisible();
    await expect(page.getByText("Completed").first()).toBeVisible();
    await expectAccessiblePage(page);
    await takeScreenshot(page, "32-admin-payin-result");
    expectCleanErrors(errors);
  });

  test("shows the run in history and the salary transaction detail", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await signInAdmin(page);

    await page.goto("/admin/runs");
    await expect(
      page.getByRole("heading", { name: "Admin runs" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Ada Lovelace" })).toBeVisible();

    await page.goto("/admin/transactions");
    await page.locator("#q").fill(customerEmail);
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(
      page.getByRole("link", { name: "Ada Lovelace" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "View", exact: true }).click();

    await expect(
      page.getByRole("heading", { name: "Payment details" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Payment details" })
        .getByText("Provider reference"),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Admin pay-in breakdown" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Admin pay-in breakdown" })
        .getByText("Rent rule"),
    ).toBeVisible();
    await expectAccessiblePage(page);
    await takeScreenshot(page, "33-admin-transaction-detail");
    expectCleanErrors(errors);
  });

  test("updates the admin profile from admin settings", async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await signInAdmin(page);

    await page.goto("/admin/settings");
    await expect(
      page.getByRole("heading", { name: "Admin settings" }),
    ).toBeVisible();
    await page.locator("#firstName").fill("Ada");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Admin profile updated.")).toBeVisible();
    await expectAccessiblePage(page);
    expectCleanErrors(errors);
  });
});

async function signInAdmin(page: import("@playwright/test").Page) {
  await page.goto("/admin/sign-in");
  await page.locator("#email").fill(adminEmail);
  await page.locator("#password").fill(adminPassword);
  await page.getByRole("button", { name: "Sign in to admin" }).click();
  await expect(page).toHaveURL(/\/admin$/);
}
