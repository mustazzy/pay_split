// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WalletTargetCard } from "@/components/wallets/wallet-target-card";
import { WalletMoveToSalary } from "@/components/wallets/wallet-move-to-salary";
import { formatMinorUnits } from "@/lib/format/money";
import type {
  MoveToSalaryResponse,
  WalletDetailView,
} from "@/lib/wallets/view-types";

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

function updatedWallet(
  targetAmountMinor: number | null,
  currentMinor = 90_000,
): WalletDetailView {
  return {
    id: "w1",
    name: "Rent savings",
    category: "rent",
    targetAmountMinor,
    description: null,
    currency: "NGN",
    balance: {
      currency: "NGN",
      postedBalanceMinor: currentMinor,
      pendingHoldMinor: 0,
      availableBalanceMinor: currentMinor,
    },
    targetProgress:
      targetAmountMinor === null
        ? null
        : {
            targetAmountMinor,
            currentAmountMinor: currentMinor,
            remainingAmountMinor: Math.max(0, targetAmountMinor - currentMinor),
            percentComplete: Math.min(
              100,
              Math.round((currentMinor / targetAmountMinor) * 10000) / 100,
            ),
          },
    linkedRule: null,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    totalAllocatedMinor: currentMinor,
    totalMovedBackMinor: 0,
    pendingTransactionCount: 0,
    activity: [],
  };
}

function moveResponse(
  amountMinor = 25_050,
  availableAfter = 74_950,
): MoveToSalaryResponse {
  return {
    movement: {
      id: "move-1",
      reference: "w2s:user:move-key",
      type: "wallet_to_salary",
      status: "succeeded",
      amountMinor,
      currency: "NGN",
      walletId: "w1",
      description: "Moved wallet funds to salary account",
      createdAt: "2026-12-22T10:00:00.000Z",
      postedAt: "2026-12-22T10:00:00.000Z",
      completedAt: "2026-12-22T10:00:00.000Z",
    },
    walletBalance: {
      currency: "NGN",
      postedBalanceMinor: availableAfter,
      pendingHoldMinor: 0,
      availableBalanceMinor: availableAfter,
    },
    salaryBalance: {
      currency: "NGN",
      postedBalanceMinor: 500_000,
      pendingHoldMinor: 0,
      availableBalanceMinor: 500_000,
    },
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
  document.body.style.overflow = "";
});

describe("WalletTargetCard", () => {
  it("edits the target in naira and sends kobo to the API", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { wallet: updatedWallet(150_050, 150_050) } }),
    );
    render(
      <WalletTargetCard
        walletId="w1"
        walletName="Rent savings"
        currency="NGN"
        initialTargetAmountMinor={120_000}
        initialTargetProgress={{
          targetAmountMinor: 120_000,
          currentAmountMinor: 90_000,
          remainingAmountMinor: 30_000,
          percentComplete: 75,
        }}
      />,
    );

    expect(screen.getByText("75% complete")).toBeTruthy();
    expect(screen.getByText("₦300.00 left to reach this target.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Edit target" }));
    const input = screen.getByLabelText("Target amount");
    expect((input as HTMLInputElement).value).toBe("1200");
    await user.clear(input);
    await user.type(input, "1,500.50");
    await user.click(screen.getByRole("button", { name: "Save target" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/wallets/w1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetAmountMinor: 150_050 }),
    });
    await waitFor(() => {
      expect(screen.getByText("Target updated.")).toBeTruthy();
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByText("100% complete")).toBeTruthy();
    expect(screen.getByText("Target reached")).toBeTruthy();
  });

  it("removes a target by sending null", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { wallet: updatedWallet(null, 90_000) } }),
    );
    render(
      <WalletTargetCard
        walletId="w1"
        walletName="Rent savings"
        currency="NGN"
        initialTargetAmountMinor={120_000}
        initialTargetProgress={{
          targetAmountMinor: 120_000,
          currentAmountMinor: 90_000,
          remainingAmountMinor: 30_000,
          percentComplete: 75,
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit target" }));
    await user.click(screen.getByRole("button", { name: "Remove target" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/v1/wallets/w1", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetAmountMinor: null }),
      });
    });
    await waitFor(() => {
      expect(screen.getByText("Target removed.")).toBeTruthy();
    });
    expect(screen.getByText("No target set")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add target" })).toBeTruthy();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("validates target input and surfaces API failures", async () => {
    const user = userEvent.setup();
    render(
      <WalletTargetCard
        walletId="w1"
        walletName="Rent savings"
        currency="NGN"
        initialTargetAmountMinor={null}
        initialTargetProgress={null}
      />,
    );

    expect(screen.getByRole("button", { name: "Add target" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add target" }));
    await user.type(screen.getByLabelText("Target amount"), "0");
    await user.click(screen.getByRole("button", { name: "Save target" }));

    expect(
      screen.getByText("Enter an amount greater than zero."),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Please check the highlighted fields.",
            fields: { targetAmountMinor: "Target amount is too large" },
          },
        },
        400,
      ),
    );
    await user.clear(screen.getByLabelText("Target amount"));
    await user.type(screen.getByLabelText("Target amount"), "5000");
    await user.click(screen.getByRole("button", { name: "Save target" }));

    await waitFor(() => {
      expect(screen.getByText("Target amount is too large")).toBeTruthy();
    });
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("shows a form error for session expiry and network failure", async () => {
    const user = userEvent.setup();
    render(
      <WalletTargetCard
        walletId="w1"
        walletName="Rent savings"
        currency="NGN"
        initialTargetAmountMinor={null}
        initialTargetProgress={null}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add target" }));
    await user.type(screen.getByLabelText("Target amount"), "5000");

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { error: { code: "UNAUTHORIZED", message: "Sign in to continue." } },
        401,
      ),
    );
    await user.click(screen.getByRole("button", { name: "Save target" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Your session has expired. Sign in again to update this target.",
      );
    });

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await user.click(screen.getByRole("button", { name: "Save target" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "We couldn't reach PaySplit. Check your connection and try again.",
      );
    });
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe("WalletMoveToSalary", () => {
  it("validates, reviews and confirms a move with an Idempotency-Key", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      jsonResponse({ data: moveResponse(25_050, 74_950) }, 201),
    );
    render(
      <WalletMoveToSalary
        walletId="w1"
        walletName="Rent savings"
        currency="NGN"
        initialAvailableBalanceMinor={100_000}
      />,
    );

    expect(
      screen.getByText(
        `${formatMinorUnits(100_000, "NGN")} is available to move. You will review the amount before confirming.`,
      ),
    ).toBeTruthy();

    await user.click(
      screen.getByRole("button", { name: "Move to salary account" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Move to salary account",
    });
    expect(document.body.style.overflow).toBe("hidden");

    await user.click(within(dialog).getByRole("button", { name: "Review move" }));
    expect(within(dialog).getByText("Enter an amount.")).toBeTruthy();

    const amountInput = within(dialog).getByLabelText("Amount");
    await user.type(amountInput, "1500");
    await user.click(within(dialog).getByRole("button", { name: "Review move" }));
    expect(
      within(dialog).getByText(
        `Enter an amount up to ${formatMinorUnits(100_000, "NGN")} available in this wallet.`,
      ),
    ).toBeTruthy();

    await user.clear(amountInput);
    await user.type(amountInput, "250.50");
    await user.click(within(dialog).getByRole("button", { name: "Review move" }));

    expect(
      within(dialog).getByRole("heading", { name: "Review move" }),
    ).toBeTruthy();
    expect(within(dialog).getByText("Rent savings")).toBeTruthy();
    expect(within(dialog).getByText("Salary account")).toBeTruthy();
    expect(
      within(dialog).getByText(formatMinorUnits(25_050, "NGN")),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Confirm move" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/wallets/w1/move-to-salary");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["content-type"]).toBe(
      "application/json",
    );
    expect(
      (init.headers as Record<string, string>)["Idempotency-Key"],
    ).toMatch(/^wallet-move-/);
    expect(init.body).toBe(JSON.stringify({ amountMinor: 25_050 }));

    await waitFor(() => {
      expect(screen.getByText("Move completed")).toBeTruthy();
    });
    expect(
      screen.getByText(
        `${formatMinorUnits(25_050, "NGN")} moved from Rent savings to your salary account.`,
      ),
    ).toBeTruthy();
    expect(screen.getByText("w2s:user:move-key")).toBeTruthy();
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("");
  });

  it("reuses the same idempotency key when retrying a failed confirmation", async () => {
    const user = userEvent.setup();
    fetchMock
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(
        jsonResponse({ data: moveResponse(50_000, 50_000) }, 201),
      );
    render(
      <WalletMoveToSalary
        walletId="w1"
        walletName="Rent savings"
        currency="NGN"
        initialAvailableBalanceMinor={100_000}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Move to salary account" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Move to salary account",
    });
    await user.type(within(dialog).getByLabelText("Amount"), "500");
    await user.click(within(dialog).getByRole("button", { name: "Review move" }));
    await user.click(within(dialog).getByRole("button", { name: "Confirm move" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "We couldn't reach PaySplit. Check your connection and try again.",
      );
    });

    await user.click(within(dialog).getByRole("button", { name: "Confirm move" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    const firstHeaders = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    const secondHeaders = fetchMock.mock.calls[1][1].headers as Record<
      string,
      string
    >;
    expect(secondHeaders["Idempotency-Key"]).toBe(
      firstHeaders["Idempotency-Key"],
    );
    expect(fetchMock.mock.calls[1][1].body).toBe(
      fetchMock.mock.calls[0][1].body,
    );
    await waitFor(() => {
      expect(screen.getByText("Move completed")).toBeTruthy();
    });
  });

  it("surfaces KYC and insufficient funds errors while keeping review open", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async () =>
      jsonResponse(
        {
          error: {
            code: "KYC_NOT_APPROVED",
            message: "Verify your identity to unlock this financial action.",
          },
        },
        403,
      ),
    );
    render(
      <WalletMoveToSalary
        walletId="w1"
        walletName="Rent savings"
        currency="NGN"
        initialAvailableBalanceMinor={100_000}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Move to salary account" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Move to salary account",
    });
    await user.click(within(dialog).getByRole("button", { name: "Use full balance" }));
    await user.click(within(dialog).getByRole("button", { name: "Review move" }));
    await user.click(within(dialog).getByRole("button", { name: "Confirm move" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "Verify your identity before moving wallet funds to your salary account.",
      );
    });
    expect(screen.getByRole("dialog")).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "Confirm move" }));
    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "Verify your identity before moving wallet funds to your salary account.",
      );
    });
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("disables moving when no funds are available and closes with Escape", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <WalletMoveToSalary
        walletId="w1"
        walletName="Rent savings"
        currency="NGN"
        initialAvailableBalanceMinor={0}
      />,
    );

    expect(
      (
        screen.getByRole("button", {
          name: "Move to salary account",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      screen.getByText("There are no available funds to move right now."),
    ).toBeTruthy();

    rerender(
      <WalletMoveToSalary
        walletId="w1"
        walletName="Rent savings"
        currency="NGN"
        initialAvailableBalanceMinor={100_000}
      />,
    );
    const trigger = screen.getByRole("button", {
      name: "Move to salary account",
    }) as HTMLButtonElement;
    expect(trigger.disabled).toBe(false);
    await user.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe("");
  });
});
