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
import { BeneficiaryActions } from "@/components/beneficiaries/beneficiary-actions";
import type { BeneficiaryDetailView } from "@/lib/beneficiaries/view-types";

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

function detail(
  overrides: Partial<BeneficiaryDetailView> = {},
): BeneficiaryDetailView {
  return {
    id: "b1",
    name: "Landlord",
    category: "rent",
    bankCode: "058",
    bankName: "Guaranty Trust Bank",
    accountNumberMasked: "••••••6789",
    accountName: "ADA OBI",
    narration: "Monthly rent",
    resolvedAt: "2026-12-01T09:00:00.000Z",
    deletedAt: null,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    linkedRule: {
      id: "r1",
      name: "Landlord rule",
      method: "fixed",
      value: 50_000,
      priority: 1,
      status: "active",
      activatedAt: "2026-12-02T09:00:00.000Z",
      createdAt: "2026-12-02T09:00:00.000Z",
      updatedAt: "2026-12-02T09:00:00.000Z",
    },
    recentTransfers: [],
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
  document.body.style.overflow = "";
});

describe("BeneficiaryActions edit flow", () => {
  it("edits beneficiary details and refreshes the page", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { beneficiary: detail() } }),
    );
    render(<BeneficiaryActions beneficiary={detail()} />);

    await user.click(screen.getByRole("button", { name: "Edit beneficiary" }));
    const dialog = screen.getByRole("dialog", { name: "Edit beneficiary" });
    expect(document.body.style.overflow).toBe("hidden");
    expect(
      (within(dialog).getByLabelText("Beneficiary name") as HTMLInputElement)
        .value,
    ).toBe("Landlord");
    expect(
      (within(dialog).getByLabelText("Category") as HTMLSelectElement).value,
    ).toBe("rent");

    const nameInput = within(dialog).getByLabelText("Beneficiary name");
    await user.clear(nameInput);
    await user.type(nameInput, "New landlord");
    await user.selectOptions(
      within(dialog).getByLabelText("Category"),
      "utilities",
    );
    const narration = within(dialog).getByLabelText("Narration (optional)");
    await user.clear(narration);
    await user.type(narration, "Utility payment");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/beneficiaries/b1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "New landlord",
        category: "utilities",
        narration: "Utility payment",
      }),
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(screen.getByText("Beneficiary updated.")).toBeTruthy();
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(document.body.style.overflow).toBe("");
  });

  it("validates edits and requires resolving a new bank account", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/v1/banks?currency=NGN") {
        return jsonResponse({ data: { banks: BANKS } });
      }
      if (url.startsWith("/api/v1/banks/resolve")) {
        return jsonResponse({
          data: {
            account: {
              bankCode: "035",
              bankName: "Wema Bank",
              accountName: "CHIOMA EZE",
              accountNumberMasked: "••••••7890",
            },
          },
        });
      }
      if (
        url === "/api/v1/beneficiaries/b1" &&
        init?.method === "PATCH"
      ) {
        return jsonResponse({ data: { beneficiary: detail() } });
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    render(<BeneficiaryActions beneficiary={detail()} />);

    await user.click(screen.getByRole("button", { name: "Edit beneficiary" }));
    const dialog = screen.getByRole("dialog", { name: "Edit beneficiary" });
    const nameInput = within(dialog).getByLabelText("Beneficiary name");
    await user.clear(nameInput);
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(
      within(dialog).getByText("Beneficiary name is required."),
    ).toBeTruthy();
    expect(within(dialog).getByRole("alert").textContent).toContain(
      "Please check the highlighted fields.",
    );
    expect(fetchMock).not.toHaveBeenCalled();

    await user.type(nameInput, "Landlord");
    await user.click(within(dialog).getByLabelText("Change bank account"));
    await waitFor(() => {
      expect(
        (within(dialog).getByLabelText("Bank") as HTMLSelectElement).disabled,
      ).toBe(false);
    });
    await user.selectOptions(within(dialog).getByLabelText("Bank"), "035");
    await user.type(
      within(dialog).getByLabelText("Account number"),
      "1234567890",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(
      within(dialog).getByText("Resolve the account name to continue."),
    ).toBeTruthy();
    expect(within(dialog).getByRole("alert").textContent).toContain(
      "Resolve the new account name before saving.",
    );
    expect(
      fetchMock.mock.calls.some(([url]) => url === "/api/v1/beneficiaries/b1"),
    ).toBe(false);

    await user.click(
      within(dialog).getByRole("button", { name: "Resolve account name" }),
    );
    await within(dialog).findByText("CHIOMA EZE");
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).startsWith("/api/v1/banks/resolve?bankCode=035"),
      ),
    ).toBe(true);

    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/beneficiaries/b1",
        expect.objectContaining({
          method: "PATCH",
          headers: { "content-type": "application/json" },
        }),
      );
    });
    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === "/api/v1/beneficiaries/b1" &&
        (init as RequestInit | undefined)?.method === "PATCH",
    );
    expect(JSON.parse((patchCall?.[1] as RequestInit).body as string)).toEqual({
      name: "Landlord",
      category: "rent",
      narration: "Monthly rent",
      bankCode: "035",
      accountNumber: "1234567890",
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(screen.getByText("Beneficiary updated.")).toBeTruthy();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("shows server field errors, session expiry and network failures while keeping the dialog open", async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Please check the highlighted fields.",
              fields: {
                name: "Beneficiary name is already in use",
                narration: "Narration is not allowed",
              },
            },
          },
          400,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "UNAUTHORIZED",
              message: "Sign in to continue.",
            },
          },
          401,
        ),
      )
      .mockRejectedValueOnce(new Error("offline"));
    render(<BeneficiaryActions beneficiary={detail()} />);

    await user.click(screen.getByRole("button", { name: "Edit beneficiary" }));
    const dialog = screen.getByRole("dialog", { name: "Edit beneficiary" });
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(
        within(dialog).getByText("Beneficiary name is already in use"),
      ).toBeTruthy();
    });
    expect(
      within(dialog).getByText("Narration is not allowed"),
    ).toBeTruthy();
    expect(within(dialog).getByRole("alert").textContent).toContain(
      "Please check the highlighted fields.",
    );

    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "Your session has expired. Sign in again to update this beneficiary.",
      );
    });

    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "We couldn't reach PaySplit. Check your connection and try again.",
      );
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("closes the edit dialog with Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    render(<BeneficiaryActions beneficiary={detail()} />);

    const trigger = screen.getByRole("button", { name: "Edit beneficiary" });
    await user.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe("BeneficiaryActions remove flow", () => {
  it("confirms removal, navigates back to beneficiaries and closes with Escape", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { beneficiary: { id: "b1" } } }),
    );
    const beneficiary = detail({ linkedRule: null });
    render(<BeneficiaryActions beneficiary={beneficiary} />);

    const trigger = screen.getByRole("button", { name: "Remove beneficiary" });
    await user.click(trigger);
    let dialog = screen.getByRole("dialog", { name: "Remove beneficiary?" });
    expect(document.body.style.overflow).toBe("hidden");
    expect(
      within(dialog).getByText(/Past transfers stay in your history/),
    ).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe("");

    await user.click(trigger);
    dialog = screen.getByRole("dialog", { name: "Remove beneficiary?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(trigger);
    dialog = screen.getByRole("dialog", { name: "Remove beneficiary?" });
    await user.click(
      within(dialog).getByRole("button", { name: "Remove beneficiary" }),
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/v1/beneficiaries/b1", {
        method: "DELETE",
      });
    });
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith("/beneficiaries");
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("");
  });

  it("shows the linked rule warning and keeps the dialog open on a 409 error", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          error: {
            code: "BENEFICIARY_HAS_LINKED_RULE",
            message:
              "Delete or reconfigure the linked split rule before removing this beneficiary.",
          },
        },
        409,
      ),
    );
    render(<BeneficiaryActions beneficiary={detail()} />);

    await user.click(screen.getByRole("button", { name: "Remove beneficiary" }));
    const dialog = screen.getByRole("dialog", { name: "Remove beneficiary?" });
    expect(
      within(dialog).getByText(/This beneficiary is linked to the split rule/),
    ).toBeTruthy();
    expect(within(dialog).getByText("Landlord rule")).toBeTruthy();

    await user.click(
      within(dialog).getByRole("button", { name: "Remove beneficiary" }),
    );
    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "Delete or reconfigure the linked split rule before removing this beneficiary.",
      );
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("surfaces session expiry and network failures on removal", async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "UNAUTHORIZED",
              message: "Sign in to continue.",
            },
          },
          401,
        ),
      )
      .mockRejectedValueOnce(new Error("offline"));
    render(<BeneficiaryActions beneficiary={detail()} />);

    await user.click(screen.getByRole("button", { name: "Remove beneficiary" }));
    const dialog = screen.getByRole("dialog", { name: "Remove beneficiary?" });
    const confirm = within(dialog).getByRole("button", {
      name: "Remove beneficiary",
    });

    await user.click(confirm);
    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "Your session has expired. Sign in again to remove this beneficiary.",
      );
    });

    await user.click(confirm);
    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "We couldn't reach PaySplit. Check your connection and try again.",
      );
    });
    expect(router.push).not.toHaveBeenCalled();
  });
});
