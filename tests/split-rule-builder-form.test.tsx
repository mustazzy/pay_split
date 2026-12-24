// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SplitRuleBuilderForm } from "@/components/split-rules/split-rule-builder-form";
import type {
  SplitRuleDestinationOption,
  SplitRuleDetailView,
} from "@/lib/split-rules/view-types";

const router = vi.hoisted(() => ({
  push: vi.fn(),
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

const destinations: SplitRuleDestinationOption[] = [
  {
    type: "wallet",
    id: "11111111-1111-4111-8111-111111111111",
    name: "Rent savings",
    detail: "Rent · ₦20,000.00 available",
    existingRuleId: null,
  },
  {
    type: "beneficiary",
    id: "22222222-2222-4222-8222-222222222222",
    name: "Landlord",
    detail: "Guaranty Trust Bank · ••••••6789",
    existingRuleId: null,
  },
];

function detailRule(
  overrides: Partial<SplitRuleDetailView> = {},
): SplitRuleDetailView {
  return {
    id: "rule-1",
    name: "Rent",
    destinationType: "wallet",
    destinationId: destinations[0].id,
    destination: {
      type: "wallet",
      id: destinations[0].id,
      name: "Rent savings",
      category: "rent",
      currency: "NGN",
      bankCode: null,
      bankName: null,
      accountNumberMasked: null,
      accountName: null,
    },
    method: "fixed",
    value: 5_000_000,
    valueUnit: "minor",
    priority: 1,
    status: "draft",
    activatedAt: null,
    deletedAt: null,
    readiness: { ready: false, blockers: ["RULE_NOT_ACTIVE"] },
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    executionHistory: [],
    ...overrides,
  };
}

beforeEach(() => {
  router.push.mockReset();
  router.refresh.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SplitRuleBuilderForm", () => {
  it("creates a fixed draft rule with kobo and routes to review", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { rule: detailRule() } }, 201),
    );
    render(<SplitRuleBuilderForm destinations={destinations} />);

    await user.type(screen.getByLabelText("Rule name"), "  Rent  ");
    await user.selectOptions(
      screen.getByLabelText("Destination"),
      `wallet:${destinations[0].id}`,
    );
    await user.type(screen.getByLabelText("Fixed amount"), "50,000.50");
    await user.selectOptions(screen.getByLabelText("Priority"), "2");
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/split-rules", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Rent",
        destinationType: "wallet",
        destinationId: destinations[0].id,
        method: "fixed",
        value: 5_000_050,
        priority: 2,
      }),
    });
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith("/split?review=rule-1");
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("creates a percentage rule in integer basis points", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          data: {
            rule: detailRule({
              name: "Family support",
              destinationType: "beneficiary",
              destinationId: destinations[1].id,
              method: "percentage",
              value: 1_250,
              valueUnit: "basis_points",
            }),
          },
        },
        201,
      ),
    );
    render(<SplitRuleBuilderForm destinations={destinations} />);

    await user.type(screen.getByLabelText("Rule name"), "Family support");
    await user.selectOptions(
      screen.getByLabelText("Destination"),
      `beneficiary:${destinations[1].id}`,
    );
    await user.selectOptions(
      screen.getByLabelText("Allocation method"),
      "percentage",
    );
    await user.type(screen.getByLabelText("Percentage"), "12.5");
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(
      JSON.parse(fetchMock.mock.calls[0][1].body as string),
    ).toEqual({
      name: "Family support",
      destinationType: "beneficiary",
      destinationId: destinations[1].id,
      method: "percentage",
      value: 1_250,
      priority: 1,
    });
  });

  it("preselects a destination provided by the route and validates fields", async () => {
    const user = userEvent.setup();
    render(
      <SplitRuleBuilderForm
        destinations={destinations}
        initialDestination={{ type: "wallet", id: destinations[0].id }}
      />,
    );

    expect(
      (screen.getByLabelText("Destination") as HTMLSelectElement).value,
    ).toBe(`wallet:${destinations[0].id}`);

    await user.click(screen.getByRole("button", { name: "Save draft" }));

    expect(screen.getByText("Rule name is required.")).toBeTruthy();
    expect(screen.getByText("Enter a fixed amount.")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "Please check the highlighted fields.",
    );
    expect(fetchMock).not.toHaveBeenCalled();

    await user.selectOptions(
      screen.getByLabelText("Allocation method"),
      "percentage",
    );
    await user.type(screen.getByLabelText("Percentage"), "100.01");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(
      screen.getByText("Percentage must be between 0.01% and 100%."),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows server field errors and session expiry messages", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Please check the highlighted fields.",
            fields: {
              name: "Rule name must be 100 characters or fewer",
              destinationId: "Choose a valid destination",
            },
          },
        },
        400,
      ),
    );
    render(<SplitRuleBuilderForm destinations={destinations} />);

    await user.type(screen.getByLabelText("Rule name"), "Rent");
    await user.selectOptions(
      screen.getByLabelText("Destination"),
      `wallet:${destinations[0].id}`,
    );
    await user.type(screen.getByLabelText("Fixed amount"), "500");
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    expect(
      await screen.findByText("Rule name must be 100 characters or fewer"),
    ).toBeTruthy();
    expect(screen.getByText("Choose a valid destination")).toBeTruthy();

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            code: "UNAUTHORIZED",
            message: "Sign in required.",
          },
        },
        401,
      ),
    );
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(
      await screen.findByText(
        "Your session has expired. Sign in again to save this rule.",
      ),
    ).toBeTruthy();
  });

  it("edits an existing rule and calls onSaved", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    const existing = detailRule({
      id: "rule-9",
      name: "Old name",
      method: "percentage",
      value: 750,
      priority: 3,
    });
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: { rule: detailRule({ id: "rule-9", name: "New name" }) },
      }),
    );
    render(
      <SplitRuleBuilderForm
        mode="edit"
        rule={existing}
        destinations={destinations}
        onSaved={onSaved}
      />,
    );

    expect((screen.getByLabelText("Rule name") as HTMLInputElement).value).toBe(
      "Old name",
    );
    expect(
      (screen.getByLabelText("Percentage") as HTMLInputElement).value,
    ).toBe("7.5");
    expect((screen.getByLabelText("Priority") as HTMLSelectElement).value).toBe(
      "3",
    );

    await user.clear(screen.getByLabelText("Rule name"));
    await user.type(screen.getByLabelText("Rule name"), "New name");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/split-rules/rule-9");
    expect(fetchMock.mock.calls[0][1].method).toBe("PATCH");
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ id: "rule-9", name: "New name" }),
    );
    expect(router.push).not.toHaveBeenCalled();
  });

  it("opens the existing rule when the selected destination already has one", async () => {
    const user = userEvent.setup();
    const existingDestinations: SplitRuleDestinationOption[] = [
      {
        ...destinations[0],
        existingRuleId: "rule-existing",
      },
    ];
    render(<SplitRuleBuilderForm destinations={existingDestinations} />);

    await user.selectOptions(
      screen.getByLabelText("Destination"),
      `wallet:${existingDestinations[0].id}`,
    );

    expect(router.push).toHaveBeenCalledWith("/split?edit=rule-existing");
    expect(
      screen.getByRole("alert").textContent,
    ).toContain("This destination already has a split rule");
  });

  it("opens the existing rule when the server reports a duplicate destination", async () => {
    const user = userEvent.setup();
    const existingDestinations: SplitRuleDestinationOption[] = [
      {
        ...destinations[0],
        existingRuleId: "rule-existing",
      },
    ];
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            code: "RULE_ALREADY_EXISTS_FOR_DESTINATION",
            message:
              "A split rule already exists for this destination. Edit the existing rule instead.",
          },
        },
        409,
      ),
    );
    render(
      <SplitRuleBuilderForm
        destinations={existingDestinations}
        initialDestination={{ type: "wallet", id: destinations[0].id }}
      />,
    );

    await user.type(screen.getByLabelText("Rule name"), "Rent");
    await user.type(screen.getByLabelText("Fixed amount"), "500");
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith("/split?edit=rule-existing");
    });
  });

  it("explains how to add a destination before creating a rule", () => {
    render(<SplitRuleBuilderForm destinations={[]} />);

    expect(screen.getByText("No destinations yet")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Create wallet" }).getAttribute("href"),
    ).toBe("/wallets/new");
    expect(
      screen
        .getByRole("link", { name: "Create beneficiary" })
        .getAttribute("href"),
    ).toBe("/beneficiaries/new");
  });
});
