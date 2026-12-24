// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RunNowCard } from "@/components/dashboard/run-now-card";
import type {
  DashboardRunNowPreview,
  DashboardRunNowView,
} from "@/lib/dashboard/view-types";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh, push: vi.fn() }),
}));

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function eligibleView(
  overrides: Partial<DashboardRunNowView> = {},
): DashboardRunNowView {
  return {
    eligible: true,
    blockers: [],
    currency: "NGN",
    availableBalanceMinor: 4_100_000,
    totalRequestedMinor: 1_000_000,
    totalAllocatedMinor: 1_000_000,
    remainderMinor: 3_100_000,
    allocationCount: 1,
    message: null,
    ...overrides,
  };
}

function preview(
  overrides: Partial<DashboardRunNowPreview> = {},
): DashboardRunNowPreview {
  return {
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
      {
        ruleId: "rule-2",
        ruleName: "Family support",
        destinationType: "beneficiary",
        destinationName: "Landlord",
        requestedMinor: 500_000,
        allocatedMinor: 0,
        status: "skipped",
        skipReason: "insufficient_funds",
      },
    ],
    reviewToken: "review-token-1",
    ...overrides,
  };
}

function execution(overrides: Record<string, unknown> = {}) {
  return {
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
    ...overrides,
  };
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  mocks.refresh.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("RunNowCard", () => {
  it("reviews a preview and confirms a manual split with an idempotency key", async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ data: { preview: preview() } }))
      .mockResolvedValueOnce(
        jsonResponse({ data: { execution: execution() } }, 201),
      );

    render(<RunNowCard initialView={eligibleView()} />);

    expect(screen.getByRole("heading", { name: "Run Now" })).toBeTruthy();
    expect(screen.getByText("₦41,000.00")).toBeTruthy();
    expect(screen.getByText("₦10,000.00")).toBeTruthy();
    expect(screen.getByText("₦31,000.00")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Review Run Now" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Review Run Now",
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/v1/splits/run-now/preview",
    );
    expect(within(dialog).getByText("Rent rule")).toBeTruthy();
    expect(within(dialog).getByText("Family support")).toBeTruthy();
    expect(within(dialog).getByText("Planned")).toBeTruthy();
    expect(within(dialog).getAllByText("Skipped").length).toBeGreaterThanOrEqual(
      1,
    );
    expect(within(dialog).getByText("Insufficient funds")).toBeTruthy();
    expect(within(dialog).getAllByText("₦10,000.00").length).toBeGreaterThanOrEqual(
      1,
    );
    expect(within(dialog).getByText("₦5,000.00")).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "Run split now" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe("/api/v1/splits/run-now");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers["content-type"]).toBe("application/json");
    expect(headers["Idempotency-Key"]).toBeTruthy();
    expect(JSON.parse(String(init.body))).toEqual({
      confirm: true,
      reviewToken: "review-token-1",
      expectedPoolMinor: 4_100_000,
      expectedTotalAllocatedMinor: 1_000_000,
    });

    const status = await screen.findByRole("status");
    expect(within(status).getAllByText("Split completed").length).toBeGreaterThan(0);
    expect(
      within(status).getByText(
        "₦10,000.00 was allocated from ₦41,000.00.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("shows a blocked state when the fresh preview has no available funds", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          preview: preview({
            canRun: false,
            blockers: ["NO_AVAILABLE_FUNDS"],
            message:
              "There are no available unallocated funds in your salary account.",
            totalRequestedMinor: 0,
            totalAllocatedMinor: 0,
            remainderMinor: 0,
            allocations: [],
            reviewToken: null,
          }),
        },
      }),
    );

    render(<RunNowCard initialView={eligibleView()} />);
    await user.click(screen.getByRole("button", { name: "Review Run Now" }));

    expect(
      await screen.findByText(
        "There are no available unallocated funds in your salary account right now.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Review Run Now" })).toBeNull();
    expect(
      screen.getByRole("link", { name: "View wallets" }).getAttribute("href"),
    ).toBe("/wallets");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("recovers when loading the preview fails and retries", async () => {
    const user = userEvent.setup();
    fetchMock
      .mockRejectedValueOnce(new TypeError("network down"))
      .mockResolvedValueOnce(jsonResponse({ data: { preview: preview() } }));

    render(<RunNowCard initialView={eligibleView()} />);
    await user.click(screen.getByRole("button", { name: "Review Run Now" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "We couldn't reach PaySplit. Check your connection and try again.",
    );
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Review Run Now" }));
    expect(
      await screen.findByRole("dialog", { name: "Review Run Now" }),
    ).toBeTruthy();
  });

  it("keeps the review dialog open and explains a stale plan on confirm failure", async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ data: { preview: preview() } }))
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "SPLIT_REVIEW_STALE",
              message:
                "The split plan changed since you reviewed it. Review the updated amounts and confirm again.",
            },
          },
          409,
        ),
      );

    render(<RunNowCard initialView={eligibleView()} />);
    await user.click(screen.getByRole("button", { name: "Review Run Now" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Review Run Now",
    });
    await user.click(within(dialog).getByRole("button", { name: "Run split now" }));

    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "Your salary funds changed since you reviewed this plan. Close this dialog and review again.",
    );
    expect(screen.getByRole("dialog", { name: "Review Run Now" })).toBeTruthy();
    expect(mocks.refresh).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders KYC and missing-rule blockers without a review action", () => {
    render(
      <RunNowCard
        initialView={eligibleView({
          eligible: false,
          blockers: ["KYC_NOT_APPROVED"],
          availableBalanceMinor: 0,
          totalRequestedMinor: 0,
          totalAllocatedMinor: 0,
          remainderMinor: 0,
          allocationCount: 0,
          message: "Verify your identity to unlock Run Now.",
        })}
      />,
    );

    expect(
      screen.getByText(
        "Identity verification must be approved before you can run a split.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Review Run Now" })).toBeNull();

    cleanup();
    render(
      <RunNowCard
        initialView={eligibleView({
          eligible: false,
          blockers: ["NO_ACTIVE_RULES"],
          availableBalanceMinor: 2_000_000,
          totalRequestedMinor: 0,
          totalAllocatedMinor: 0,
          remainderMinor: 0,
          allocationCount: 0,
          message: "Add and activate a split rule to run a manual split.",
        })}
      />,
    );

    expect(
      screen.getByText(
        "Add and activate a split rule to run a manual split.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("₦20,000.00 is currently available in your salary account."),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Set up split rules" }).getAttribute(
        "href",
      ),
    ).toBe("/split");
  });
});
