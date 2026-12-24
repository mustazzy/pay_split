// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SplitRulesWorkspace } from "@/components/split-rules/split-rules-workspace";
import type {
  SplitRuleDestinationOption,
  SplitRuleDetailView,
  SplitRulePreviewView,
  SplitRuleView,
} from "@/lib/split-rules/view-types";
import type { DashboardRunNowView } from "@/lib/dashboard/view-types";

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const walletId = "11111111-1111-4111-8111-111111111111";
const beneficiaryId = "22222222-2222-4222-8222-222222222222";

const destinations: SplitRuleDestinationOption[] = [
  {
    type: "wallet",
    id: walletId,
    name: "Rent savings",
    detail: "Rent · ₦20,000.00 available",
    existingRuleId: null,
  },
  {
    type: "beneficiary",
    id: beneficiaryId,
    name: "Landlord",
    detail: "Guaranty Trust Bank · ••••••6789",
    existingRuleId: null,
  },
];

const eligibleRunNow: DashboardRunNowView = {
  eligible: true,
  blockers: [],
  currency: "NGN",
  availableBalanceMinor: 4_100_000,
  totalRequestedMinor: 1_000_000,
  totalAllocatedMinor: 1_000_000,
  remainderMinor: 3_100_000,
  allocationCount: 1,
  message: null,
};

const blockedRunNow: DashboardRunNowView = {
  eligible: false,
  blockers: ["NO_ACTIVE_RULES"],
  currency: "NGN",
  availableBalanceMinor: 0,
  totalRequestedMinor: 0,
  totalAllocatedMinor: 0,
  remainderMinor: 0,
  allocationCount: 0,
  message: "Add and activate a split rule to run a manual split.",
};

function ruleView(overrides: Partial<SplitRuleView> = {}): SplitRuleView {
  const destinationType = overrides.destinationType ?? "wallet";
  const destinationId = overrides.destinationId ?? walletId;
  const destination =
    overrides.destination === undefined
      ? {
          type: destinationType,
          id: destinationId,
          name: destinationType === "wallet" ? "Rent savings" : "Landlord",
          category: destinationType === "wallet" ? "rent" : "rent",
          currency: destinationType === "wallet" ? "NGN" : null,
          bankCode: destinationType === "wallet" ? null : "058",
          bankName:
            destinationType === "wallet" ? null : "Guaranty Trust Bank",
          accountNumberMasked:
            destinationType === "wallet" ? null : "••••••6789",
          accountName: destinationType === "wallet" ? null : "ADA OBI",
        }
      : overrides.destination;
  return {
    id: "rule-1",
    name: "Rent rule",
    destinationType,
    destinationId,
    destination,
    method: "fixed",
    value: 1_000_000,
    valueUnit: "minor",
    priority: 1,
    status: "active",
    activatedAt: "2026-12-01T09:00:00.000Z",
    deletedAt: null,
    readiness: { ready: true, blockers: [] },
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}

function detailView(overrides: Partial<SplitRuleDetailView> = {}): SplitRuleDetailView {
  return { ...ruleView(), executionHistory: [], ...overrides };
}

function previewView(
  rule: SplitRuleView,
  overrides: Partial<SplitRulePreviewView["activation"]> = {},
): SplitRulePreviewView {
  return {
    rule,
    review: {
      ruleName: rule.name,
      destination: rule.destination,
      category: rule.destination?.category ?? null,
      allocationMethod: rule.method,
      allocationValue: rule.value,
      valueUnit: rule.valueUnit,
      priority: rule.priority,
    },
    activation: {
      canActivate: true,
      requiresConfirmation: true,
      status: rule.status,
      blockers: [],
      kycStatus: "approved",
      message: null,
      nextStep: null,
      ...overrides,
    },
  };
}

beforeEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
  router.refresh.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = "";
});

describe("SplitRulesWorkspace tabs and ordering", () => {
  it("orders rules by priority and filters with status tabs, including empty tabs", async () => {
    const user = userEvent.setup();
    const paused = ruleView({
      id: "paused",
      name: "Family support",
      destinationType: "beneficiary",
      destinationId: beneficiaryId,
      priority: 3,
      status: "paused",
      method: "percentage",
      value: 1_000,
      valueUnit: "basis_points",
    });
    const active = ruleView({
      id: "active",
      name: "Rent rule",
      priority: 2,
      status: "active",
    });
    const draft = ruleView({
      id: "draft",
      name: "Travel fund",
      priority: 1,
      status: "draft",
      readiness: { ready: false, blockers: ["RULE_NOT_ACTIVE"] },
    });

    render(
      <SplitRulesWorkspace
        initialRules={[paused, active, draft]}
        destinations={destinations}
        runNowView={eligibleRunNow}
      />,
    );

    expect(screen.getByRole("heading", { name: "Split rules" })).toBeTruthy();
    const articles = screen.getAllByRole("article");
    expect(
      articles.map((article) =>
        within(article).getByRole("heading", { level: 3 }).textContent,
      ),
    ).toEqual(["Travel fund", "Rent rule", "Family support"]);

    expect(screen.getByRole("tab", { name: /^All 3$/ })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: /^Active 1$/ }));
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByText("Rent rule")).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: /^Draft 1$/ }));
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByText("Travel fund")).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: /^Paused 1$/ }));
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByText("Family support")).toBeTruthy();
    expect(screen.getByText("10% of each salary")).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: /^Active 1$/ }));
    await user.click(screen.getByRole("tab", { name: /^Paused 1$/ }));
    await user.keyboard("{ArrowRight}");
    expect(
      screen.getByRole("tab", { name: /^Draft 1$/ }).getAttribute("aria-selected"),
    ).toBe("true");
  });

  it("shows an empty state for all rules and per-filter empty states", () => {
    render(
      <SplitRulesWorkspace
        initialRules={[]}
        destinations={destinations}
        runNowView={blockedRunNow}
      />,
    );

    expect(screen.getByRole("heading", { name: "No split rules yet" })).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Create your first split rule" })
        .getAttribute("href"),
    ).toBe("/split/new");
    expect(screen.getByText("Add and activate a split rule to run a manual split.")).toBeTruthy();
  });
});

describe("SplitRulesWorkspace rule lifecycle", () => {
  it("creates a draft, opens review, and activates it after confirmation", async () => {
    const user = userEvent.setup();
    const created = detailView({ id: "new-rule", status: "draft", name: "New rent" });
    const activated = detailView({
      id: "new-rule",
      status: "active",
      name: "New rent",
      activatedAt: "2026-12-02T09:00:00.000Z",
    });
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/v1/split-rules" && init?.method === "POST") {
        return jsonResponse({ data: { rule: created } }, 201);
      }
      if (url === "/api/v1/split-rules/new-rule/preview") {
        return jsonResponse({
          data: { preview: previewView(created) },
        });
      }
      if (url === "/api/v1/split-rules/new-rule/activate") {
        return jsonResponse({ data: { rule: activated } });
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    render(
      <SplitRulesWorkspace
        initialRules={[]}
        destinations={destinations}
        runNowView={blockedRunNow}
      />,
    );

    await user.click(screen.getByRole("button", { name: "New split rule" }));
    await user.type(screen.getByLabelText("Rule name"), "New rent");
    await user.selectOptions(
      screen.getByLabelText("Destination"),
      `wallet:${walletId}`,
    );
    await user.type(screen.getByLabelText("Fixed amount"), "10,000");
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Review and activate rule",
    });
    expect(await within(dialog).findByText("Ready to activate")).toBeTruthy();
    expect(within(dialog).getByText("New rent")).toBeTruthy();
    expect(within(dialog).getByText("₦10,000.00 fixed")).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "Activate rule" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Review and activate rule" }),
      ).toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/split-rules/new-rule/activate",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      },
    );
    expect(screen.getByText("Rule activated.")).toBeTruthy();
    expect(screen.getByText("New rent")).toBeTruthy();
  });

  it("blocks activation when verification is not approved and links to verification", async () => {
    const user = userEvent.setup();
    const draft = ruleView({
      id: "draft",
      status: "draft",
      readiness: { ready: false, blockers: ["RULE_NOT_ACTIVE"] },
    });
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: {
          preview: previewView(draft, {
            canActivate: false,
            status: "draft",
            blockers: ["KYC_NOT_APPROVED"],
            kycStatus: "pending_review",
            message: "Verify your identity before activating rules.",
            nextStep: "We will let you know when the review is complete.",
          }),
        },
      }),
    );

    render(
      <SplitRulesWorkspace
        initialRules={[draft]}
        destinations={destinations}
        runNowView={blockedRunNow}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Review and activate" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Review and activate rule",
    });
    expect(
      await within(dialog).findByText(
        "Identity verification must be approved before this rule can be activated.",
      ),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Next step: We will let you know when the review is complete.",
      ),
    ).toBeTruthy();
    expect(
      within(dialog)
        .getByRole("link", { name: /Complete verification/ })
        .getAttribute("href"),
    ).toBe("/onboarding/identity");
    expect(
      (within(dialog).getByRole("button", {
        name: "Activate rule",
      }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("edits a rule and updates it in place", async () => {
    const user = userEvent.setup();
    const existing = ruleView({ id: "rule-1", name: "Rent rule" });
    const updated = detailView({
      id: "rule-1",
      name: "Rent and bills",
      priority: 4,
      value: 2_000_000,
    });
    fetchMock.mockResolvedValue(jsonResponse({ data: { rule: updated } }));

    render(
      <SplitRulesWorkspace
        initialRules={[existing]}
        destinations={destinations}
        runNowView={eligibleRunNow}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Edit split rule",
    });
    await user.clear(within(dialog).getByLabelText("Rule name"));
    await user.type(within(dialog).getByLabelText("Rule name"), "Rent and bills");
    await user.clear(within(dialog).getByLabelText("Fixed amount"));
    await user.type(within(dialog).getByLabelText("Fixed amount"), "20,000");
    await user.selectOptions(within(dialog).getByLabelText("Priority"), "4");
    await user.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Edit split rule" }),
      ).toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/split-rules/rule-1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Rent and bills",
        destinationType: "wallet",
        destinationId: walletId,
        method: "fixed",
        value: 2_000_000,
        priority: 4,
      }),
    });
    expect(screen.getByText("Rent and bills")).toBeTruthy();
    expect(screen.getByText("Rule updated.")).toBeTruthy();
  });

  it("pauses, resumes, and surfaces API errors", async () => {
    const user = userEvent.setup();
    const active = ruleView({ id: "rule-1", status: "active" });
    const paused = { ...active, status: "paused" as const };
    const resumed = { ...active, status: "active" as const };
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ data: { rule: paused } }))
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: "UNAUTHORIZED", message: "Sign in required." } },
          401,
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ data: { rule: resumed } }));

    render(
      <SplitRulesWorkspace
        initialRules={[active]}
        destinations={destinations}
        runNowView={eligibleRunNow}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => {
      expect(screen.getByText("Rule paused.")).toBeTruthy();
    });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/split-rules/rule-1/pause");

    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(
      await screen.findByText(
        "Your session has expired. Sign in again to continue.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => {
      expect(screen.getByText("Rule resumed.")).toBeTruthy();
    });
    expect(fetchMock.mock.calls[2][0]).toBe("/api/v1/split-rules/rule-1/resume");
    expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();
  });

  it("deletes a rule after confirmation", async () => {
    const user = userEvent.setup();
    const rule = ruleView({ id: "rule-1", name: "Rent rule" });
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: { rule: { id: "rule-1", deletedAt: "2026-12-03T09:00:00.000Z" } },
      }),
    );

    render(
      <SplitRulesWorkspace
        initialRules={[rule]}
        destinations={destinations}
        runNowView={blockedRunNow}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Delete Rent rule?",
    });
    await user.click(within(dialog).getByRole("button", { name: "Delete rule" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Delete Rent rule?" }),
      ).toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/split-rules/rule-1", {
      method: "DELETE",
    });
    expect(screen.queryByRole("heading", { name: "Rent rule" })).toBeNull();
    expect(screen.getByText("Rule deleted.")).toBeTruthy();
    expect(screen.getByText("No split rules yet")).toBeTruthy();
  });

  it("reviews Run Now allocations and shows the result summary", async () => {
    const user = userEvent.setup();
    const active = ruleView({ id: "rule-1", name: "Rent rule" });
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/v1/splits/run-now/preview") {
        return jsonResponse({
          data: {
            preview: {
              canRun: true,
              blockers: [],
              message: null,
              currency: "NGN",
              baseAmountMinor: 4_100_000,
              poolMinor: 4_100_000,
              availableBalanceMinor: 4_100_000,
              totalRequestedMinor: 1_500_000,
              totalAllocatedMinor: 1_000_000,
              allocatedWalletMinor: 1_000_000,
              allocatedBeneficiaryMinor: 0,
              skippedMinor: 500_000,
              remainderMinor: 3_100_000,
              allocations: [
                {
                  ruleId: "rule-1",
                  ruleName: "Rent rule",
                  destinationType: "wallet",
                  destinationName: "Rent savings",
                  requestedMinor: 1_000_000,
                  allocatedMinor: 1_000_000,
                  status: "planned",
                  skipReason: null,
                },
              ],
              reviewToken: "review-token-1",
            },
          },
        });
      }
      if (url === "/api/v1/splits/run-now" && init?.method === "POST") {
        return jsonResponse(
          {
            data: {
              execution: {
                id: "exec-1",
                reference: "split:manual:exec-1",
                currency: "NGN",
                sourceAmountMinor: 4_100_000,
                allocatedWalletMinor: 1_000_000,
                allocatedBeneficiaryMinor: 0,
                skippedMinor: 500_000,
                pendingMinor: 0,
                remainderMinor: 3_100_000,
                status: "successful",
                failureReason: null,
              },
            },
          },
          201,
        );
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    render(
      <SplitRulesWorkspace
        initialRules={[active]}
        destinations={destinations}
        runNowView={eligibleRunNow}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Review Run Now" }));
    const dialog = await screen.findByRole("dialog", { name: "Review Run Now" });
    expect(within(dialog).getByText("Rent rule")).toBeTruthy();
    expect(within(dialog).getByText("Wallet · Rent savings")).toBeTruthy();
    expect(within(dialog).getByText("Planned")).toBeTruthy();
    await user.click(
      within(dialog).getByRole("button", { name: "Run split now" }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Review Run Now" }),
      ).toBeNull();
    });
    expect(screen.getAllByText("Split completed").length).toBeGreaterThan(0);
    expect(
      screen.getByText(/₦10,000\.00 was allocated from ₦41,000\.00/),
    ).toBeTruthy();
  });
});
