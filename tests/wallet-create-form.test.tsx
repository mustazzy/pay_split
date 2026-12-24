// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WalletCreateForm } from "@/components/wallets/wallet-create-form";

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

async function fillValidForm(
  user: ReturnType<typeof userEvent.setup>,
  overrides: { name?: string; category?: string; target?: string; description?: string } = {},
) {
  await user.type(
    screen.getByLabelText("Wallet name"),
    overrides.name ?? "Rent savings",
  );
  await user.selectOptions(
    screen.getByLabelText("Category"),
    overrides.category ?? "rent",
  );
  if (overrides.target) {
    await user.type(screen.getByLabelText("Target amount (optional)"), overrides.target);
  }
  if (overrides.description) {
    await user.type(
      screen.getByLabelText("Description (optional)"),
      overrides.description,
    );
  }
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

describe("WalletCreateForm", () => {
  it("creates a wallet with kobo target and opens the new wallet", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { wallet: { id: "wallet-1" } } }, 201),
    );
    render(<WalletCreateForm />);

    await fillValidForm(user, {
      name: "Rent savings",
      target: "12,500.50",
      description: "  Save for next year's rent  ",
    });
    await user.click(screen.getByRole("button", { name: "Save wallet" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/wallets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Rent savings",
        category: "rent",
        targetAmountMinor: 1_250_050,
        description: "Save for next year's rent",
      }),
    });
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith("/wallets/wallet-1");
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("saves without optional target or description", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { wallet: { id: "wallet-2" } } }, 201),
    );
    render(<WalletCreateForm />);

    await fillValidForm(user, { name: "Emergency fund", category: "emergency" });
    await user.click(screen.getByRole("button", { name: "Save wallet" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(
      JSON.parse(fetchMock.mock.calls[0][1].body as string),
    ).toEqual({
      name: "Emergency fund",
      category: "emergency",
      targetAmountMinor: null,
      description: null,
    });
  });

  it("saves then routes to the split rule builder with the new wallet selected", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { wallet: { id: "wallet-3" } } }, 201),
    );
    render(<WalletCreateForm />);

    await fillValidForm(user);
    await user.click(
      screen.getByRole("button", { name: "Save and create rule" }),
    );

    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(
        "/split?destinationType=wallet&destinationId=wallet-3&create=1",
      );
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("validates required fields and target amounts before calling the API", async () => {
    const user = userEvent.setup();
    render(<WalletCreateForm />);

    await user.click(screen.getByRole("button", { name: "Save wallet" }));

    expect(screen.getByText("Wallet name is required.")).toBeTruthy();
    expect(screen.getByText("Select a wallet category.")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "Please check the highlighted fields.",
    );
    expect(fetchMock).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Wallet name"), "Rent");
    await user.selectOptions(screen.getByLabelText("Category"), "rent");
    const target = screen.getByLabelText("Target amount (optional)");
    await user.type(target, "abc");
    await user.click(screen.getByRole("button", { name: "Save wallet" }));
    expect(
      screen.getByText("Use numbers only, with up to 2 decimal places."),
    ).toBeTruthy();

    await user.clear(target);
    await user.type(target, "0");
    await user.click(screen.getByRole("button", { name: "Save wallet" }));
    expect(
      screen.getByText("Enter an amount greater than zero."),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows server field errors without navigating", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Please check the highlighted fields.",
            fields: {
              name: "Wallet name is required",
              targetAmountMinor: "Target amount must be greater than zero",
            },
          },
        },
        400,
      ),
    );
    render(<WalletCreateForm />);

    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: "Save wallet" }));

    await waitFor(() => {
      expect(screen.getByText("Wallet name is required")).toBeTruthy();
    });
    expect(
      screen.getByText("Target amount must be greater than zero"),
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "Please check the highlighted fields.",
    );
    expect(router.push).not.toHaveBeenCalled();
  });

  it("shows an error when the API fails or the session expires", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "Something went wrong on our side. Please try again.",
          },
        },
        500,
      ),
    );
    render(<WalletCreateForm />);

    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: "Save wallet" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Something went wrong on our side. Please try again.",
      );
    });
    expect(router.push).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          error: {
            code: "UNAUTHORIZED",
            message: "Sign in to continue.",
          },
        },
        401,
      ),
    );
    await user.click(screen.getByRole("button", { name: "Save wallet" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Your session has expired. Sign in again to create a wallet.",
      );
    });
  });

  it("reports network failures and missing wallet ids without navigating", async () => {
    const user = userEvent.setup();
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    render(<WalletCreateForm />);

    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: "Save wallet" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "We couldn't reach PaySplit. Check your connection and try again.",
      );
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { wallet: {} } }, 201));
    await user.click(screen.getByRole("button", { name: "Save wallet" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "The wallet was created, but we couldn't open it. Check your wallets page.",
      );
    });
    expect(router.push).not.toHaveBeenCalled();
  });
});
