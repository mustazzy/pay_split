// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SalaryAccountCard } from "@/components/salary-account/salary-account-card";
import type { SalaryAccountView } from "@/lib/salary-accounts/view-types";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function activeAccount(
  overrides: Partial<SalaryAccountView> = {},
): SalaryAccountView {
  const now = new Date().toISOString();
  return {
    id: "sa-1",
    status: "active",
    statusLabel: "Ready",
    currency: "NGN",
    bankCode: "50515",
    bankName: "Moniepoint Microfinance Bank",
    accountNumber: "6254727989",
    accountName: "Ada Lovelace",
    failureReason: null,
    failureMessage: null,
    canRetry: false,
    provisionedAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const fetchMock = vi.fn();

function installClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  return writeText;
}

function installShare() {
  const share = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "share", {
    value: share,
    configurable: true,
  });
  return share;
}

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(navigator, "clipboard", {
    value: undefined,
    configurable: true,
  });
  Object.defineProperty(navigator, "share", {
    value: undefined,
    configurable: true,
  });
});

describe("SalaryAccountCard", () => {
  it("shows active account details and lets the owner copy or share them", async () => {
    const user = userEvent.setup();
    const writeText = installClipboard();
    const share = installShare();
    render(<SalaryAccountCard initialAccount={activeAccount()} />);

    expect(
      screen.getByRole("heading", { name: "Your salary account" }),
    ).toBeTruthy();
    expect(screen.getByText("Moniepoint Microfinance Bank")).toBeTruthy();
    expect(screen.getByText("Ada Lovelace")).toBeTruthy();
    expect(screen.getByText("6254727989")).toBeTruthy();
    expect(screen.getByText("Ready")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Copy details" }));
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain("Bank: Moniepoint Microfinance Bank");
    expect(copied).toContain("Account name: Ada Lovelace");
    expect(copied).toContain("Account number: 6254727989");
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Share details" }));
    expect(share).toHaveBeenCalledWith({
      title: "PaySplit salary account",
      text: copied,
    });
  });

  it("falls back to copying when the browser cannot share", async () => {
    const user = userEvent.setup();
    const writeText = installClipboard();
    render(<SalaryAccountCard initialAccount={activeAccount()} />);

    await user.click(screen.getByRole("button", { name: "Share details" }));

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(/Account details copied/),
    ).toBeTruthy();
  });

  it("starts provisioning automatically when the user has no salary account yet", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { salaryAccount: activeAccount() } }, 201),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<SalaryAccountCard initialAccount={null} />);

    expect(
      screen.getByRole("heading", {
        name: "Setting up your salary account",
      }),
    ).toBeTruthy();
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Your salary account" }),
      ).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/salary-account", {
      method: "POST",
    });
  });

  it("shows a recoverable error when auto-provisioning fails, then retries", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "SALARY_ACCOUNT_PROVIDER_UNAVAILABLE",
              message:
                "We couldn't reach the salary account provider. Please try again.",
            },
          },
          503,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({ data: { salaryAccount: activeAccount() } }, 200),
      );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(<SalaryAccountCard initialAccount={null} />);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          name: "Provider temporarily unavailable",
        }),
      ).toBeTruthy();
    });
    expect(
      screen.getByText(
        "We couldn't reach the salary account provider. Please try again.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/You can try setting it up again in a moment/),
    ).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Your salary account" }),
      ).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refreshes a pending account and shows the account once ready", async () => {
    const pending = activeAccount({
      status: "pending",
      statusLabel: "Setting up",
      bankCode: null,
      bankName: null,
      accountNumber: null,
      accountName: null,
      provisionedAt: null,
    });
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { salaryAccount: activeAccount() } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(<SalaryAccountCard initialAccount={pending} />);

    expect(
      screen.getByRole("heading", {
        name: "Setting up your salary account",
      }),
    ).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: "Refresh status" }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Your salary account" }),
      ).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/salary-account?refresh=1",
    );
    expect(screen.getByText("6254727989")).toBeTruthy();
  });

  it("shows a failed state and retries provisioning", async () => {
    const failed = activeAccount({
      status: "failed",
      statusLabel: "Setup failed",
      bankCode: null,
      bankName: null,
      accountNumber: null,
      accountName: null,
      provisionedAt: null,
      failureReason: "gateway_refused",
      failureMessage:
        "The bank couldn't open your salary account. Please try again.",
      canRetry: true,
    });
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { salaryAccount: activeAccount() } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(<SalaryAccountCard initialAccount={failed} />);

    expect(
      screen.getByRole("heading", {
        name: "We couldn't finish setting up your salary account",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "The bank couldn't open your salary account. Please try again.",
      ),
    ).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Your salary account" }),
      ).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/salary-account", {
      method: "POST",
    });
  });

  it("shows closed accounts without provisioning actions", () => {
    const closed = activeAccount({
      status: "deallocated",
      statusLabel: "Closed",
    });
    render(<SalaryAccountCard initialAccount={closed} />);

    expect(
      screen.getByRole("heading", { name: "Salary account closed" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
