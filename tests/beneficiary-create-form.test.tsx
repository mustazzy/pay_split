// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BeneficiaryCreateForm } from "@/components/beneficiaries/beneficiary-create-form";

const router = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

const fetchMock = vi.fn();

const BANKS = [
  { code: "058", name: "Guaranty Trust Bank", logoUrl: null },
  { code: "035", name: "Wema Bank", logoUrl: null },
];

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function resolveAccount(accountName = "ADA OBI") {
  return jsonResponse({
    data: {
      account: {
        bankCode: "058",
        bankName: "Guaranty Trust Bank",
        accountName,
        accountNumberMasked: "••••••6789",
      },
    },
  });
}

async function waitForBanks() {
  await waitFor(() => {
    expect(
      (screen.getByLabelText("Bank") as HTMLSelectElement).disabled,
    ).toBe(false);
  });
}

async function fillAccount(
  user: ReturnType<typeof userEvent.setup>,
  options: { name?: string; category?: string; account?: string } = {},
) {
  await user.type(
    screen.getByLabelText("Beneficiary name"),
    options.name ?? "Landlord",
  );
  await user.selectOptions(
    screen.getByLabelText("Category"),
    options.category ?? "rent",
  );
  await user.selectOptions(screen.getByLabelText("Bank"), "058");
  await user.type(
    screen.getByLabelText("Account number"),
    options.account ?? "0123456789",
  );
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

describe("BeneficiaryCreateForm", () => {
  it("loads banks, resolves the account name and saves the beneficiary", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/v1/banks?currency=NGN") {
        return jsonResponse({ data: { banks: BANKS } });
      }
      if (url.startsWith("/api/v1/banks/resolve")) {
        return resolveAccount("ADA OBI");
      }
      if (url === "/api/v1/beneficiaries" && init?.method === "POST") {
        return jsonResponse(
          { data: { beneficiary: { id: "beneficiary-1" } } },
          201,
        );
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    render(<BeneficiaryCreateForm />);

    await waitForBanks();
    expect(screen.getByRole("option", { name: "Wema Bank" })).toBeTruthy();

    await fillAccount(user, { account: "012-345 6789" });
    await user.click(
      screen.getByRole("button", { name: "Resolve account name" }),
    );

    await waitFor(() => {
      expect(screen.getByText("Account name confirmed")).toBeTruthy();
    });
    expect(screen.getByText("ADA OBI")).toBeTruthy();
    const resolveCall = fetchMock.mock.calls.find(([url]) =>
      String(url).startsWith("/api/v1/banks/resolve"),
    );
    expect(resolveCall?.[0]).toBe(
      "/api/v1/banks/resolve?bankCode=058&accountNumber=0123456789",
    );

    await user.type(screen.getByLabelText("Narration (optional)"), "Monthly rent");
    await user.click(
      screen.getByRole("button", { name: "Save beneficiary" }),
    );

    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(
        "/beneficiaries/beneficiary-1",
      );
    });
    const createCall = fetchMock.mock.calls.find(
      ([url]) => url === "/api/v1/beneficiaries",
    );
    expect(createCall?.[1]).toEqual({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Landlord",
        category: "rent",
        bankCode: "058",
        bankName: "Guaranty Trust Bank",
        accountNumber: "0123456789",
        narration: "Monthly rent",
      }),
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("saves without narration and routes to the split rule builder", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/v1/banks?currency=NGN") {
        return jsonResponse({ data: { banks: BANKS } });
      }
      if (url.startsWith("/api/v1/banks/resolve")) {
        return resolveAccount();
      }
      if (url === "/api/v1/beneficiaries" && init?.method === "POST") {
        return jsonResponse(
          { data: { beneficiary: { id: "beneficiary-2" } } },
          201,
        );
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    render(<BeneficiaryCreateForm />);

    await waitForBanks();
    await fillAccount(user);
    await user.click(
      screen.getByRole("button", { name: "Resolve account name" }),
    );
    await screen.findByText("Account name confirmed");
    await user.click(
      screen.getByRole("button", { name: "Save and create rule" }),
    );

    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(
        "/split?destinationType=beneficiary&destinationId=beneficiary-2&create=1",
      );
    });
    const createCall = fetchMock.mock.calls.find(
      ([url]) => url === "/api/v1/beneficiaries",
    );
    expect(JSON.parse(createCall?.[1].body as string)).toEqual({
      name: "Landlord",
      category: "rent",
      bankCode: "058",
      bankName: "Guaranty Trust Bank",
      accountNumber: "0123456789",
      narration: null,
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("validates required fields, account format and account resolution before saving", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/v1/banks?currency=NGN") {
        return jsonResponse({ data: { banks: BANKS } });
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    render(<BeneficiaryCreateForm />);
    await waitForBanks();

    await user.click(
      screen.getByRole("button", { name: "Save beneficiary" }),
    );

    expect(screen.getByText("Beneficiary name is required.")).toBeTruthy();
    expect(screen.getByText("Select a beneficiary category.")).toBeTruthy();
    expect(screen.getByText("Choose a bank.")).toBeTruthy();
    expect(
      screen.getByText("Enter a valid 10-digit account number."),
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "Please check the highlighted fields.",
    );

    await fillAccount(user, { account: "123" });
    await user.click(
      screen.getByRole("button", { name: "Resolve account name" }),
    );
    expect(
      screen.getByText("Enter a valid 10-digit account number."),
    ).toBeTruthy();
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).startsWith("/api/v1/banks/resolve"),
      ),
    ).toBe(false);

    await user.clear(screen.getByLabelText("Account number"));
    await user.type(screen.getByLabelText("Account number"), "0123456789");
    await user.click(
      screen.getByRole("button", { name: "Save beneficiary" }),
    );

    expect(
      screen.getByText("Resolve the account name to continue."),
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "Resolve the account name before saving this beneficiary.",
    );
    expect(
      fetchMock.mock.calls.some(([url]) => url === "/api/v1/beneficiaries"),
    ).toBe(false);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("shows resolution failures and clears the resolved name when details change", async () => {
    const user = userEvent.setup();
    let resolveAttempt = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/v1/banks?currency=NGN") {
        return jsonResponse({ data: { banks: BANKS } });
      }
      if (url.startsWith("/api/v1/banks/resolve")) {
        resolveAttempt += 1;
        if (resolveAttempt === 1) {
          return jsonResponse(
            {
              error: {
                code: "ACCOUNT_RESOLUTION_FAILED",
                message:
                  "We couldn't resolve that account. Check the bank and account number.",
              },
            },
            422,
          );
        }
        return resolveAccount();
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    render(<BeneficiaryCreateForm />);
    await waitForBanks();
    await fillAccount(user);

    await user.click(
      screen.getByRole("button", { name: "Resolve account name" }),
    );
    await waitFor(() => {
      expect(
        screen.getByText(
          "We couldn't resolve that account. Check the bank and account number.",
        ),
      ).toBeTruthy();
    });

    await user.click(
      screen.getByRole("button", { name: "Resolve account name" }),
    );
    await screen.findByText("Account name confirmed");
    expect(screen.getByText("ADA OBI")).toBeTruthy();

    await user.type(screen.getByLabelText("Account number"), "0");
    expect(screen.queryByText("Account name confirmed")).toBeNull();
    expect(screen.queryByText("ADA OBI")).toBeNull();
  });

  it("shows server field errors, session expiry, network failures and missing ids", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/v1/banks?currency=NGN") {
        return jsonResponse({ data: { banks: BANKS } });
      }
      if (url.startsWith("/api/v1/banks/resolve")) {
        return resolveAccount();
      }
      if (url === "/api/v1/beneficiaries" && init?.method === "POST") {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Please check the highlighted fields.",
              fields: {
                name: "Beneficiary name is already in use",
                accountNumber: "Account number was rejected",
              },
            },
          },
          400,
        );
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    render(<BeneficiaryCreateForm />);
    await waitForBanks();
    await fillAccount(user);
    await user.click(
      screen.getByRole("button", { name: "Resolve account name" }),
    );
    await screen.findByText("Account name confirmed");
    await user.click(
      screen.getByRole("button", { name: "Save beneficiary" }),
    );

    await waitFor(() => {
      expect(
        screen.getByText("Beneficiary name is already in use"),
      ).toBeTruthy();
    });
    expect(screen.getByText("Account number was rejected")).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();

    fetchMock.mockImplementationOnce(async () =>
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
    await user.click(
      screen.getByRole("button", { name: "Save beneficiary" }),
    );
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Your session has expired. Sign in again to add this beneficiary.",
      );
    });

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await user.click(
      screen.getByRole("button", { name: "Save beneficiary" }),
    );
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "We couldn't reach PaySplit. Check your connection and try again.",
      );
    });

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { beneficiary: {} } }, 201),
    );
    await user.click(
      screen.getByRole("button", { name: "Save beneficiary" }),
    );
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "The beneficiary was saved, but we could not open it. Check your beneficiaries page.",
      );
    });
    expect(router.push).not.toHaveBeenCalled();
  });

  it("recovers when the bank list fails to load", async () => {
    const user = userEvent.setup();
    fetchMock
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(jsonResponse({ data: { banks: BANKS } }));
    render(<BeneficiaryCreateForm />);

    const retry = await screen.findByRole("button", {
      name: "Retry bank list",
    });
    expect(
      screen.getByText(
        "We couldn't reach PaySplit. Check your connection and try again.",
      ),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("Bank") as HTMLSelectElement).disabled,
    ).toBe(true);

    await user.click(retry);
    await waitForBanks();
    const bankSelect = screen.getByLabelText("Bank");
    await user.click(bankSelect);
    expect(within(bankSelect).getByText("Guaranty Trust Bank")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Retry bank list" }),
    ).toBeNull();
  });
});
