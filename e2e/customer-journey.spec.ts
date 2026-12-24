import { test, expect, type Page } from "@playwright/test";
import { E2E_PASSWORD } from "./constants";
import {
  attachErrorCollectors,
  creditSalaryAndProcess,
  expectAccessiblePage,
  expectCleanErrors,
  expectFieldErrorWiring,
  extractVerificationLink,
  getProviderAccounts,
  makeRunId,
  selfiePngBuffer,
  splitRulesCard,
  startDownload,
  takeScreenshot,
  uniqueEmail,
  waitFor,
  waitForMailFor,
} from "./helpers";

const runId = makeRunId();
const email = uniqueEmail(runId);
const newPassword = "Password456!";
let password = E2E_PASSWORD;

interface SalaryAccountView {
  accountNumber: string;
}

interface SplitExecutionSummary {
  id: string;
  status: string;
  trigger: string;
}

async function getSalaryAccount(page: Page): Promise<SalaryAccountView> {
  const response = await page.request.get("/api/v1/salary-account");
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as {
    data: { salaryAccount: SalaryAccountView };
  };
  return body.data.salaryAccount;
}

async function getSplitExecutions(
  page: Page,
  query = "",
): Promise<SplitExecutionSummary[]> {
  const response = await page.request.get(
    `/api/v1/splits/executions${query ? `?${query}` : ""}`,
  );
  if (!response.ok()) return [];
  const body = (await response.json()) as {
    data: { executions?: SplitExecutionSummary[] };
  };
  return body.data.executions ?? [];
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/sign-in");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function registerVerifyOnboard(page: Page): Promise<void> {
  await page.goto("/register");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(
    page.getByText("Please check the highlighted fields."),
  ).toBeVisible();
  await expectFieldErrorWiring(page, "firstName", "First name is required");
  await expect(page.locator("#firstName")).toBeFocused();

  await page.locator("#firstName").fill("Ada");
  await page.locator("#lastName").fill("Lovelace");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("#confirmPassword").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(
    page.getByRole("heading", { name: "Check your inbox" }),
  ).toBeVisible();

  const mail = await waitForMailFor(email, (message) =>
    /verify|confirm|activate/i.test(message.subject),
  );
  await page.goto(extractVerificationLink(mail));
  await expect(
    page.getByRole("heading", { name: "Email verified" }),
  ).toBeVisible();

  await signIn(page);

  await page.goto("/onboarding/profile");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(
    page.getByText("Please check the highlighted fields."),
  ).toBeVisible();
  await expectFieldErrorWiring(page, "countryCode", "Select your country");
  await expect(page.locator("#countryCode")).toBeFocused();

  await page.locator("#countryCode").selectOption("NG");
  await page.locator("#phone").fill("8012345678");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(
    page.getByRole("heading", { name: "Profile saved" }),
  ).toBeVisible();

  await page.goto("/onboarding/identity");
  await expectAccessiblePage(page);
  await page.locator("#identifier").fill("123");
  await page.getByRole("button", { name: "Verify identity" }).click();
  await expect(
    page.getByText("Please check the highlighted field."),
  ).toBeVisible();
  await expectFieldErrorWiring(
    page,
    "identifier",
    "Enter a valid 11-digit BVN.",
  );
  await expect(page.locator("#identifier")).toBeFocused();

  await page.locator("#identifier").fill("70123456789");
  await page.getByRole("button", { name: "Verify identity" }).click();
  await expect(page.locator("#code")).toBeVisible();

  await page.locator("#code").fill("1");
  await page.getByRole("button", { name: "Verify code" }).click();
  await expectFieldErrorWiring(
    page,
    "code",
    "Enter the 4-10 digit code we sent you.",
  );
  await expect(page.locator("#code")).toBeFocused();

  await page.locator("#code").fill("1234");
  await page.getByRole("button", { name: "Verify code" }).click();
  await expect(page.locator("#selfie-input")).toBeAttached();
  await page.locator("#selfie-input").setInputFiles({
    name: "selfie.png",
    mimeType: "image/png",
    buffer: selfiePngBuffer(),
  });
  await page
    .getByRole("button", { name: "Complete liveness check" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Your identity is verified" }),
  ).toBeVisible({ timeout: 30_000 });
  await takeScreenshot(page, "09-kyc-approved");

  await page.goto("/dashboard");
  await expect(
    page.getByRole("heading", { name: /your salary account/i }),
  ).toBeVisible({ timeout: 30_000 });
}

async function creditSalary(page: Page, amountMinor: number): Promise<void> {
  const account = await getSalaryAccount(page);
  const providerAccounts = await getProviderAccounts(account.accountNumber);
  expect(providerAccounts.length).toBeGreaterThan(0);
  await creditSalaryAndProcess({
    virtualAccountReference: providerAccounts[0].reference,
    amountMinor,
    reference: `sal-${runId}-${Date.now()}`,
  });
}

test.describe.serial("customer journey", () => {
  test("onboards through register, verify, profile, KYC and salary account", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await registerVerifyOnboard(page);

    await expect(page.getByRole("heading", { name: "Welcome, Ada." })).toBeVisible();
    await expect(
      page.getByText("Add and activate a split rule to run a manual split."),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Set up split rules" }).first(),
    ).toBeVisible();

    // Keyboard users reach the skip link first.
    await page.keyboard.press("Tab");
    const skipLink = page.getByRole("link", { name: "Skip to main content" });
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeVisible();

    await expectAccessiblePage(page);
    await takeScreenshot(page, "10-onboarded-dashboard");
    expectCleanErrors(errors);
  });

  test("validates and creates a wallet, then edits its target", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await signIn(page);

    await page.goto("/wallets");
    await expectAccessiblePage(page);
    await expect(
      page.getByRole("heading", { name: "Your wallets", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("No wallets yet")).toBeVisible();

    await page.goto("/wallets/new");
    await expectAccessiblePage(page);
    await expect(
      page.getByRole("heading", { name: "Create a wallet" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Save wallet" }).click();
    await expect(
      page.getByText("Please check the highlighted fields."),
    ).toBeVisible();
    await expectFieldErrorWiring(
      page,
      "walletName",
      "Wallet name is required.",
    );
    await expectFieldErrorWiring(
      page,
      "walletCategory",
      "Select a wallet category.",
    );
    await expect(page.locator("#walletName")).toBeFocused();

    await page.locator("#walletName").fill("Rent savings");
    await page.locator("#walletCategory").selectOption("rent");
    await page.locator("#targetAmount").fill("100000");
    await page
      .locator("#walletDescription")
      .fill("Save toward next year's rent");
    await page.getByRole("button", { name: "Save wallet" }).click();

    await expect(page).toHaveURL(/\/wallets\/[0-9a-f-]+$/);
    await expect(
      page.getByRole("heading", { name: "Rent savings" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Available balance" }),
    ).toBeVisible();
    await expect(page.getByText("Posted balance")).toBeVisible();
    await expect(page.getByText("Pending holds", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Target progress" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Move to salary account" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Move to salary account" }),
    ).toBeDisabled();
    await expect(
      page.getByText("There are no available funds to move right now."),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Lifetime totals" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Linked split rule" }),
    ).toBeVisible();
    await expect(page.getByText("No split rule linked")).toBeVisible();
    await expectAccessiblePage(page);
    await takeScreenshot(page, "11-wallet-detail");

    await page.getByRole("button", { name: "Edit target" }).click();
    await page.locator("#walletTargetAmount").fill("120000");
    await page.getByRole("button", { name: "Save target" }).click();
    await expect(page.getByText("Target updated.")).toBeVisible();
    await expect(page.getByText(/120,000/).first()).toBeVisible();

    expectCleanErrors(errors);
  });

  test("validates and creates a beneficiary with account name lookup, edits and opens remove dialog", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await signIn(page);

    await page.goto("/beneficiaries");
    await expectAccessiblePage(page);
    await expect(
      page.getByRole("heading", { name: "Your beneficiaries", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("No beneficiaries yet")).toBeVisible();

    await page.goto("/beneficiaries/new");
    await expectAccessiblePage(page);
    await expect(
      page.getByRole("heading", { name: "Add a beneficiary" }),
    ).toBeVisible();
    await expect(page.locator("#beneficiaryBank")).toBeEnabled();

    await page.getByRole("button", { name: "Save beneficiary" }).click();
    await expect(
      page.getByText("Please check the highlighted fields."),
    ).toBeVisible();
    await expectFieldErrorWiring(
      page,
      "beneficiaryName",
      "Beneficiary name is required.",
    );
    await expect(page.locator("#beneficiaryName")).toBeFocused();

    await page.locator("#beneficiaryName").fill("Landlord");
    await page.locator("#beneficiaryCategory").selectOption("rent");
    await page
      .locator("#beneficiaryBank")
      .selectOption({ label: "Guaranty Trust Bank" });
    await page.locator("#beneficiaryAccountNumber").fill("0123456789");
    await page.getByRole("button", { name: "Save beneficiary" }).click();
    await expect(
      page.getByText(
        "Resolve the account name before saving this beneficiary.",
      ),
    ).toBeVisible();
    await expectFieldErrorWiring(
      page,
      "beneficiaryAccountNumber",
      "Resolve the account name to continue.",
    );
    await expect(page.locator("#beneficiaryAccountNumber")).toBeFocused();

    await page.getByRole("button", { name: "Resolve account name" }).click();
    await expect(page.getByText("Account name confirmed")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("ADA OBI")).toBeVisible();
    await page.locator("#beneficiaryNarration").fill("Monthly rent");
    await page.getByRole("button", { name: "Save beneficiary" }).click();

    await expect(page).toHaveURL(/\/beneficiaries\/[0-9a-f-]+$/);
    await expect(
      page.getByRole("heading", { name: "Landlord" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Bank account" }),
    ).toBeVisible();
    await expect(page.getByText("ADA OBI").first()).toBeVisible();
    await expect(page.getByText("Verified with bank")).toBeVisible();
    await expect(page.getByText("Verified on")).toBeVisible();
    await expect(page.getByText("Monthly rent")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Transfers", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("No transfers yet")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Linked split rule" }),
    ).toBeVisible();
    await expect(page.getByText("No split rule linked")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Create split rule" }),
    ).toBeVisible();
    await expectAccessiblePage(page);
    await takeScreenshot(page, "12-beneficiary-detail");

    await page.getByRole("button", { name: "Edit beneficiary" }).click();
    const editDialog = page.getByRole("dialog", {
      name: "Edit beneficiary",
    });
    await expect(editDialog).toBeVisible();
    await expect(page.locator("#editBeneficiaryName")).toBeFocused();
    await page.locator("#editBeneficiaryName").fill("Landlord (Rent)");
    await editDialog.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Beneficiary updated.")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Landlord (Rent)" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Remove beneficiary" }).click();
    const removeDialog = page.getByRole("dialog", {
      name: "Remove beneficiary?",
    });
    await expect(removeDialog).toBeVisible();
    await expect(
      removeDialog.getByRole("button", { name: "Cancel" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(removeDialog).toHaveCount(0);

    expectCleanErrors(errors);
  });

  test("validates, creates, reviews, activates, edits, pauses and resumes split rules", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await signIn(page);

    await page.goto("/split");
    await expectAccessiblePage(page);
    await expect(
      page.getByRole("heading", { name: "Split rules", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("No split rules yet")).toBeVisible();

    // Tabs support roving focus with arrow, Home and End keys.
    const allRulesTab = page.getByRole("tab", { name: /^All/ });
    const activeRulesTab = page.getByRole("tab", { name: /^Active/ });
    const draftRulesTab = page.getByRole("tab", { name: /^Draft/ });
    await expect(allRulesTab).toHaveAttribute("aria-selected", "true");
    await allRulesTab.focus();
    await page.keyboard.press("ArrowRight");
    await expect(activeRulesTab).toBeFocused();
    await expect(activeRulesTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel")).toBeVisible();
    await page.keyboard.press("End");
    await expect(draftRulesTab).toBeFocused();
    await expect(draftRulesTab).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Home");
    await expect(allRulesTab).toBeFocused();
    await expect(allRulesTab).toHaveAttribute("aria-selected", "true");

    await page.getByRole("button", { name: "New split rule" }).click();
    await expect(
      page.getByRole("heading", { name: "Create a split rule" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(
      page.getByText("Please check the highlighted fields."),
    ).toBeVisible();
    const ruleNameInput = page.getByLabel("Rule name");
    await expect(ruleNameInput).toHaveAttribute("aria-invalid", "true");
    await expect(ruleNameInput).toBeFocused();
    await expect(page.getByText("Rule name is required.")).toBeVisible();

    await ruleNameInput.fill("Rent savings rule");
    await page.getByLabel("Destination").selectOption({ label: "Rent savings" });
    await page.getByLabel("Fixed amount").fill("5000");
    await page.getByRole("button", { name: "Save draft" }).click();

    await expect(
      page.getByRole("heading", { name: "Review and activate rule" }),
    ).toBeVisible();
    await expect(page.getByText("Ready to activate")).toBeVisible();
    await page.getByRole("button", { name: "Activate rule" }).click();
    await expect(page.getByText("Rule activated.")).toBeVisible();

    const rentRule = splitRulesCard(page, "Rent savings rule");
    await expect(rentRule).toBeVisible();
    await expect(rentRule.getByText("Priority 1")).toBeVisible();
    await expect(rentRule.getByText("Active")).toBeVisible();
    await expect(rentRule.getByText(/5,000/).first()).toBeVisible();

    await rentRule.getByRole("button", { name: "Pause" }).click();
    await expect(page.getByText("Rule paused.")).toBeVisible();
    await expect(rentRule.getByText("Paused")).toBeVisible();
    await rentRule.getByRole("button", { name: "Resume" }).click();
    await expect(page.getByText("Rule resumed.")).toBeVisible();
    await expect(rentRule.getByText("Active")).toBeVisible();

    await rentRule.getByRole("button", { name: "Edit" }).click();
    const editDialog = page.getByRole("dialog", { name: "Edit split rule" });
    await expect(editDialog).toBeVisible();
    const editNameInput = editDialog.getByLabel("Rule name");
    await editNameInput.fill("");
    await editDialog.getByRole("button", { name: "Save changes" }).click();
    await expect(
      editDialog.getByText("Please check the highlighted fields."),
    ).toBeVisible();
    await expect(editNameInput).toHaveAttribute("aria-invalid", "true");
    await expect(editNameInput).toBeFocused();

    await editNameInput.fill("Rent savings rule updated");
    await editDialog.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Rule updated.")).toBeVisible();
    await expect(
      splitRulesCard(page, "Rent savings rule updated"),
    ).toBeVisible();

    await expectAccessiblePage(page);
    await takeScreenshot(page, "13-split-rules");
    expectCleanErrors(errors);
  });

  test("credits salary, shows split history filters and execution detail", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await signIn(page);
    await creditSalary(page, 500_000);

    await waitFor("successful automatic split execution", async () => {
      const executions = await getSplitExecutions(page, "trigger=automatic");
      return (
        executions.find(
          (execution) =>
            execution.trigger === "automatic" &&
            execution.status === "successful",
        ) ?? false
      );
    });

    await page.goto("/split/history");
    await expectAccessiblePage(page);
    await expect(
      page.getByRole("heading", { name: "Split history" }),
    ).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Filter by status" }),
    ).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Filter by trigger" }),
    ).toBeVisible();
    await expect(
      page.getByText(/Showing 1 to 1 of 1 execution/),
    ).toBeVisible();

    const automaticRow = page
      .locator("article")
      .filter({ has: page.getByRole("heading", { name: "Automatic split" }) })
      .first();
    await expect(automaticRow).toBeVisible();
    await expect(automaticRow.getByText("Completed")).toBeVisible();
    await expect(automaticRow.getByText("Salary used")).toBeVisible();
    await expect(automaticRow.getByText("Remaining salary")).toBeVisible();
    await takeScreenshot(page, "14-split-history");

    await page
      .getByRole("navigation", { name: "Filter by status" })
      .getByRole("link", { name: "Failed", exact: true })
      .click();
    await expect(page).toHaveURL(/status=failed/);
    await expect(
      page.getByRole("heading", {
        name: "No executions match these filters",
      }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/split\/history$/);

    const breakdownLink = page.locator('a[href^="/split/history/"]').first();
    await expect(breakdownLink).toBeVisible();
    await breakdownLink.click();

    await expect(page).toHaveURL(/\/split\/history\/[0-9a-f-]+$/);
    await expect(page.getByRole("link", { name: "All split history" })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Automatic split" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Salary used for this split" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Allocation breakdown" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Transactions" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Receipts" }),
    ).toBeVisible();
    const salarySummary = page.locator(
      'section[aria-labelledby="execution-summary-heading"]',
    );
    await expect(
      salarySummary.getByText("Allocated to wallets"),
    ).toBeVisible();
    await expect(
      salarySummary.getByText("Transferred to beneficiaries"),
    ).toBeVisible();
    await expect(salarySummary.getByText("Skipped requested")).toBeVisible();
    await expect(salarySummary.getByText("Remaining salary")).toBeVisible();
    await expect(
      page.getByRole("link", { name: /View receipt for Rent savings/i }).first(),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: /View transaction/i }).first()).toBeVisible();

    await expectAccessiblePage(page);
    await takeScreenshot(page, "15-split-history-detail");
    expectCleanErrors(errors);
  });

  test("runs manual Run Now with review and moves wallet funds back to salary", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await signIn(page);

    // Lower the fixed allocation so salary credits leave unallocated funds.
    await page.goto("/split");
    const walletRule = splitRulesCard(page, "Rent savings rule updated");
    await walletRule.getByRole("button", { name: "Edit" }).click();
    const editDialog = page.getByRole("dialog", { name: "Edit split rule" });
    await editDialog.getByLabel("Fixed amount").fill("2000");
    await editDialog.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Rule updated.")).toBeVisible();

    await creditSalary(page, 500_000);
    await waitFor(
      "Run Now preview to become available",
      async () => {
        const response = await page.request.get("/api/v1/splits/run-now/preview");
        if (!response.ok()) return false;
        const body = (await response.json()) as {
          data: { preview: { canRun: boolean } };
        };
        return body.data.preview.canRun ? body.data.preview : false;
      },
      15_000,
    );

    await page.goto("/dashboard");
    await expectAccessiblePage(page);
    await expect(page.getByText("Available to split")).toBeVisible();
    const reviewTrigger = page.getByRole("button", { name: "Review Run Now" });
    await expect(reviewTrigger).toBeVisible();
    await reviewTrigger.click();

    const reviewDialog = page.getByRole("dialog", { name: "Review Run Now" });
    await expect(reviewDialog).toBeVisible();
    await expect(
      reviewDialog.getByRole("button", { name: "Run split now" }),
    ).toBeFocused();
    await expect(reviewDialog.getByText("Rent savings rule updated")).toBeVisible();
    await expect(reviewDialog.getByText("Wallet · Rent savings")).toBeVisible();
    await reviewDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(reviewDialog).toHaveCount(0);
    await expect(reviewTrigger).toBeFocused();

    await reviewTrigger.click();
    await expect(reviewDialog).toBeVisible();
    await reviewDialog.getByRole("button", { name: "Run split now" }).click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Split completed" })
        .first(),
    ).toBeVisible({ timeout: 30_000 });
    await takeScreenshot(page, "16-run-now-result");

    await page.goto("/wallets");
    await page.getByRole("link", { name: "Rent savings" }).first().click();
    await expect(
      page.getByRole("heading", { name: "Rent savings" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Move to salary account" }),
    ).toBeEnabled();
    await page.getByRole("button", { name: "Move to salary account" }).click();

    const moveDialog = page.getByRole("dialog");
    await expect(
      moveDialog.getByRole("heading", { name: "Move to salary account" }),
    ).toBeVisible();
    await expect(page.locator("#moveAmount")).toBeFocused();
    await page.locator("#moveAmount").fill("999999");
    await moveDialog.getByRole("button", { name: "Review move" }).click();
    await expectFieldErrorWiring(
      page,
      "moveAmount",
      "Enter an amount up to",
    );
    await expect(page.locator("#moveAmount")).toBeFocused();

    await page.locator("#moveAmount").fill("1000");
    await moveDialog.getByRole("button", { name: "Review move" }).click();
    await expect(
      moveDialog.getByRole("heading", { name: "Review move" }),
    ).toBeVisible();
    await expect(
      moveDialog.getByRole("button", { name: "Confirm move" }),
    ).toBeFocused();
    await moveDialog.getByRole("button", { name: "Confirm move" }).click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Move completed" })
        .first(),
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      page.getByText(
        "₦1,000.00 moved from Rent savings to your salary account.",
      ),
    ).toBeVisible();
    await expect(page.getByText("₦8,000.00").first()).toBeVisible();
    await takeScreenshot(page, "17-wallet-move-complete");

    await expectAccessiblePage(page);
    expectCleanErrors(errors);
  });

  test("filters transactions, downloads a receipt and downloads CSV and PDF statements", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await signIn(page);

    await page.goto("/transactions");
    await expectAccessiblePage(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Transaction history" }),
    ).toBeVisible();
    await expect(page.getByLabel("Search", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Type", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Status", { exact: true })).toBeVisible();
    await expect(page.getByLabel("From", { exact: true })).toBeVisible();
    await expect(page.getByLabel("To", { exact: true })).toBeVisible();

    await page.locator("#transaction-search").fill("zzzz-no-match");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page).toHaveURL(/search=zzzz-no-match/);
    await expect(
      page.getByRole("heading", {
        name: "No transactions match these filters",
      }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/transactions$/);

    await takeScreenshot(page, "18-transactions");

    const receiptRow = page
      .locator("article")
      .filter({ has: page.locator('a[aria-label^="Open receipt for"]') })
      .first();
    await expect(receiptRow).toBeVisible();
    await receiptRow.locator('a[aria-label^="View details for"]').click();
    await expect(page).toHaveURL(/\/transactions\?transaction=/);
    await expect(
      page.getByRole("heading", { name: "Transaction details" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "All transactions" })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Receipt" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Download receipt" }),
    ).toBeVisible();
    const receipt = await startDownload(page, () =>
      page.getByRole("link", { name: "Download receipt" }).click(),
    );
    expect(receipt.filename).toMatch(/\.pdf$/i);
    await takeScreenshot(page, "19-transaction-detail");

    await page.goto("/transactions");
    await expect(
      page.getByRole("heading", { name: "Download statement" }),
    ).toBeVisible();

    await page.locator("#statement-from").fill("2026-02-10");
    await page.locator("#statement-to").fill("2026-02-01");
    await expect(
      page.getByRole("alert").getByText(
        "Fix the statement dates before downloading.",
      ),
    ).toBeVisible();
    await expectFieldErrorWiring(
      page,
      "statement-to",
      "End date must be on or after start date.",
    );
    await expect(
      page.getByRole("button", { name: "Download CSV" }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Download PDF" }),
    ).toBeDisabled();

    await page.locator("#statement-from").fill("");
    await expectFieldErrorWiring(
      page,
      "statement-from",
      "Choose a start date.",
    );

    await page.locator("#statement-from").fill("2026-01-01");
    await page.locator("#statement-to").fill("2026-12-31");
    await expect(
      page.getByRole("link", { name: "Download CSV" }),
    ).toBeVisible();
    const csv = await startDownload(page, () =>
      page.getByRole("link", { name: "Download CSV" }).click(),
    );
    expect(csv.filename).toMatch(/\.csv$/i);
    const pdf = await startDownload(page, () =>
      page.getByRole("link", { name: "Download PDF" }).click(),
    );
    expect(pdf.filename).toMatch(/\.pdf$/i);

    await expectAccessiblePage(page);
    expectCleanErrors(errors);
  });

  test("updates profile, expected payday, notification preferences and password", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await signIn(page);

    await page.goto("/settings");
    await expectAccessiblePage(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Settings" }),
    ).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Settings sections" }),
    ).toBeVisible();
    for (const sectionId of [
      "profile",
      "verification",
      "salary-account",
      "payday",
      "notifications",
      "security",
    ]) {
      await expect(page.locator(`#${sectionId}`)).toBeVisible();
    }

    // Profile details validation and save.
    const profileSection = page.locator("#profile");
    await page.locator("#phone").fill("");
    await profileSection.getByRole("button", { name: "Save changes" }).click();
    await expect(
      profileSection.getByText("Please check the highlighted fields."),
    ).toBeVisible();
    await expectFieldErrorWiring(
      page,
      "phone",
      "Phone number is required",
    );
    await expect(page.locator("#phone")).toBeFocused();
    await page.locator("#phone").fill("8098765432");
    await profileSection.getByRole("button", { name: "Save changes" }).click();
    await expect(
      profileSection.getByText(
        "Profile saved. Your country and phone number are up to date.",
      ),
    ).toBeVisible();

    // Expected salary date validation, save, clear and save again.
    await page.locator("#expectedSalaryDay").fill("40");
    await page.getByRole("button", { name: "Save date" }).click();
    await expect(
      page.getByText("Expected salary day must be between 1 and 31").first(),
    ).toBeVisible();
    await expectFieldErrorWiring(page, "expectedSalaryDay");
    await expect(page.locator("#expectedSalaryDay")).toBeFocused();
    await page.locator("#expectedSalaryDay").fill("25");
    await page.getByRole("button", { name: "Save date" }).click();
    await expect(
      page.getByText(/Expected salary date saved\./),
    ).toBeVisible();
    await page.getByRole("button", { name: "Clear date" }).click();
    await expect(
      page.getByText("Expected salary date cleared."),
    ).toBeVisible();
    await page.locator("#expectedSalaryDay").fill("25");
    await page.getByRole("button", { name: "Save date" }).click();
    await expect(
      page.getByText(/Expected salary date saved\./),
    ).toBeVisible();

    // Notification preferences save and persist after reload.
    const receiptsToggle = page.locator("#notifyReceipts");
    const wasChecked = await receiptsToggle.isChecked();
    await receiptsToggle.setChecked(!wasChecked);
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(
      page.getByText(
        "Notification preferences saved. These choices only control optional emails and never change how your money moves.",
      ),
    ).toBeVisible();
    await takeScreenshot(page, "20-settings");
    await page.reload();
    if (wasChecked) {
      await expect(page.locator("#notifyReceipts")).not.toBeChecked();
    } else {
      await expect(page.locator("#notifyReceipts")).toBeChecked();
    }

    // Password validation and successful update.
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(
      page.getByText("Please check the highlighted fields."),
    ).toBeVisible();
    await expectFieldErrorWiring(
      page,
      "currentPassword",
      "Current password is required",
    );
    await expect(page.locator("#currentPassword")).toBeFocused();

    await page.locator("#currentPassword").fill(password);
    await page.locator("#newPassword").fill(newPassword);
    await page.locator("#confirmPassword").fill(newPassword);
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(
      page.getByText("Password updated. Other devices have been signed out."),
    ).toBeVisible();
    password = newPassword;

    expectCleanErrors(errors);
  });

  test("reconfigures rules from both destinations, guards linked beneficiary removal and deletes rules", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await signIn(page);

    // Reconfigure the wallet rule from the wallet destination page.
    await page.goto("/wallets");
    await page.getByRole("link", { name: "Rent savings" }).first().click();
    await expect(
      page.getByRole("heading", { name: "Rent savings" }),
    ).toBeVisible();
    const walletRuleCard = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Linked split rule" }) });
    await expect(walletRuleCard.getByText("Rent savings rule updated")).toBeVisible();
    await walletRuleCard.getByRole("link", { name: "Reconfigure rule" }).click();
    await expect(page).toHaveURL(/\/split\?edit=/);
    const walletEditDialog = page.getByRole("dialog", {
      name: "Edit split rule",
    });
    await expect(walletEditDialog).toBeVisible();
    await walletEditDialog.getByRole("button", { name: "Close edit dialog" }).click();
    await expect(walletEditDialog).toHaveCount(0);

    // Create and activate a beneficiary rule from the beneficiary destination.
    await page.goto("/beneficiaries");
    await page.getByRole("link", { name: "Landlord (Rent)" }).first().click();
    await expect(
      page.getByRole("heading", { name: "Landlord (Rent)" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Create split rule" }).click();
    await expect(page).toHaveURL(/destinationType=beneficiary/);
    await expect(
      page.getByRole("heading", { name: "Create a split rule" }),
    ).toBeVisible();
    await expect(page.getByLabel("Destination")).toHaveValue(/^beneficiary:/);
    await page.getByLabel("Rule name").fill("Landlord rent rule");
    await page.getByLabel("Fixed amount").fill("1000");
    await page.getByLabel("Priority").selectOption("2");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(
      page.getByRole("heading", { name: "Review and activate rule" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Activate rule" }).click();
    await expect(page.getByText("Rule activated.")).toBeVisible();
    const beneficiaryRuleCard = splitRulesCard(page, "Landlord rent rule");
    await expect(beneficiaryRuleCard).toBeVisible();
    await expect(beneficiaryRuleCard.getByText("Priority 2")).toBeVisible();
    await expect(beneficiaryRuleCard.getByText("Active")).toBeVisible();

    // Reconfigure the beneficiary rule from the beneficiary destination page.
    await page.goto("/beneficiaries");
    await page.getByRole("link", { name: "Landlord (Rent)" }).first().click();
    await expect(
      page.getByRole("heading", { name: "Landlord (Rent)" }),
    ).toBeVisible();
    const beneficiaryRuleCardOnDetail = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Linked split rule" }) });
    await expect(
      beneficiaryRuleCardOnDetail.getByText("Landlord rent rule"),
    ).toBeVisible();
    await beneficiaryRuleCardOnDetail
      .getByRole("link", { name: "Reconfigure rule" })
      .click();
    await expect(page).toHaveURL(/\/split\?edit=/);
    const beneficiaryEditDialog = page.getByRole("dialog", {
      name: "Edit split rule",
    });
    await expect(beneficiaryEditDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(beneficiaryEditDialog).toHaveCount(0);

    // A beneficiary linked to an active rule cannot be removed.
    await page.goto("/beneficiaries");
    await page.getByRole("link", { name: "Landlord (Rent)" }).first().click();
    await expect(
      page.getByRole("heading", { name: "Landlord (Rent)" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Remove beneficiary" }).click();
    const removeDialog = page.getByRole("dialog", {
      name: "Remove beneficiary?",
    });
    await expect(removeDialog).toBeVisible();
    await expect(
      removeDialog.getByText(/This beneficiary is linked to the split rule/),
    ).toBeVisible();
    await expect(removeDialog.getByText("Landlord rent rule")).toBeVisible();
    await expect(
      removeDialog.getByRole("button", { name: "Cancel" }),
    ).toBeFocused();
    await removeDialog
      .getByRole("button", { name: "Remove beneficiary", exact: true })
      .click();
    await expect(
      removeDialog.getByText(
        "Delete or reconfigure the linked split rule before removing this beneficiary.",
      ),
    ).toBeVisible();
    await expect(removeDialog).toBeVisible();
    await removeDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(removeDialog).toHaveCount(0);

    // Delete both rules, checking the delete dialog focus and escape handling.
    await page.goto("/split");
    const remainingWalletRule = splitRulesCard(
      page,
      "Rent savings rule updated",
    );
    await expect(remainingWalletRule).toBeVisible();
    await remainingWalletRule.getByRole("button", { name: "Delete" }).click();
    const walletDeleteDialog = page.getByRole("dialog", {
      name: "Delete Rent savings rule updated?",
    });
    await expect(walletDeleteDialog).toBeVisible();
    await expect(
      walletDeleteDialog.getByRole("button", { name: "Cancel" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(walletDeleteDialog).toHaveCount(0);
    await remainingWalletRule.getByRole("button", { name: "Delete" }).click();
    await expect(walletDeleteDialog).toBeVisible();
    await walletDeleteDialog.getByRole("button", { name: "Delete rule" }).click();
    await expect(page.getByText("Rule deleted.")).toBeVisible();
    await expect(
      splitRulesCard(page, "Rent savings rule updated"),
    ).toHaveCount(0);

    const remainingBeneficiaryRule = splitRulesCard(page, "Landlord rent rule");
    await expect(remainingBeneficiaryRule).toBeVisible();
    await remainingBeneficiaryRule
      .getByRole("button", { name: "Delete" })
      .click();
    const beneficiaryDeleteDialog = page.getByRole("dialog", {
      name: "Delete Landlord rent rule?",
    });
    await expect(beneficiaryDeleteDialog).toBeVisible();
    await beneficiaryDeleteDialog
      .getByRole("button", { name: "Delete rule" })
      .click();
    await expect(
      splitRulesCard(page, "Landlord rent rule"),
    ).toHaveCount(0);
    await expect(page.getByText("No split rules yet")).toBeVisible();

    // With the rules gone, the beneficiary can be removed.
    await page.goto("/beneficiaries");
    await page.getByRole("link", { name: "Landlord (Rent)" }).first().click();
    await expect(
      page.getByRole("heading", { name: "Landlord (Rent)" }),
    ).toBeVisible();
    await expect(page.getByText("No split rule linked")).toBeVisible();
    await page.getByRole("button", { name: "Remove beneficiary" }).click();
    const finalRemoveDialog = page.getByRole("dialog", {
      name: "Remove beneficiary?",
    });
    await expect(finalRemoveDialog).toBeVisible();
    await expect(
      finalRemoveDialog.getByText(/linked to the split rule/),
    ).toHaveCount(0);
    await finalRemoveDialog
      .getByRole("button", { name: "Remove beneficiary", exact: true })
      .click();
    await expect(page).toHaveURL(/\/beneficiaries$/);
    await expect(
      page.getByRole("heading", { name: "Your beneficiaries", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("No beneficiaries yet")).toBeVisible();

    expectCleanErrors(errors, ["status of 409"]);
  });

  test("mobile navigation and 320px pages remain accessible without horizontal overflow", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.setViewportSize({ width: 320, height: 800 });
    await signIn(page);
    await expectAccessiblePage(page);
    await takeScreenshot(page, "21-mobile-dashboard");

    const trigger = page.getByRole("button", {
      name: "Open navigation menu",
    });
    await expect(trigger).toBeVisible();
    await trigger.click();
    const navDialog = page.getByRole("dialog", { name: "Main navigation" });
    await expect(navDialog).toBeVisible();
    await expect(
      navDialog.getByRole("button", { name: "Close navigation menu" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(navDialog).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await trigger.click();
    await navDialog.getByRole("link", { name: "Transactions" }).click();
    await expect(page).toHaveURL(/\/transactions$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Transaction history" }),
    ).toBeVisible();
    await expectAccessiblePage(page);
    await takeScreenshot(page, "22-mobile-transactions");

    await trigger.click();
    await navDialog.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Settings" }),
    ).toBeVisible();
    await expectAccessiblePage(page);
    await takeScreenshot(page, "23-mobile-settings");

    for (const mobilePath of [
      "/wallets",
      "/beneficiaries",
      "/split",
      "/split/history",
    ]) {
      await page.goto(mobilePath);
      await expectAccessiblePage(page);
    }

    expectCleanErrors(errors);
  });
});
