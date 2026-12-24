// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProfileForm } from "@/components/onboarding/profile-form";

const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
}));

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mockFetch() {
  const fn = vi.fn();
  vi.stubGlobal("fetch", fn);
  return fn;
}

function savedProfile(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      profile: {
        countryCode: "NG",
        countryName: "Nigeria",
        phone: "0801 234 5678",
        phoneE164: "+2348012345678",
        expectedSalaryDay: null,
        nextExpectedSalaryDate: null,
        kycStatus: "not_started",
        notifySalaryReceived: true,
        notifySplitSummary: true,
        notifyReceipts: true,
        complete: true,
        ...overrides,
      },
    },
  };
}

afterEach(() => {
  cleanup();
  refresh.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("profile setup screen", () => {
  it("renders every supported country and requires both fields", async () => {
    const fetch = mockFetch();
    const user = userEvent.setup();
    render(<ProfileForm />);

    expect(screen.getByRole("heading", { name: "Set up your profile" })).toBeTruthy();
    const select = screen.getByLabelText("Country") as HTMLSelectElement;
    expect(select.value).toBe("");
    expect(
      Array.from(select.options).map((option) => option.textContent),
    ).toEqual([
      "Select your country",
      "Nigeria (+234)",
      "Ghana (+233)",
      "Kenya (+254)",
      "South Africa (+27)",
      "United Kingdom (+44)",
      "United States (+1)",
    ]);

    await user.click(screen.getByRole("button", { name: "Save and continue" }));

    expect(document.getElementById("countryCode-error")?.textContent).toBe(
      "Select your country",
    );
    expect(screen.getByText("Phone number is required")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "Please check the highlighted fields.",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("validates phone numbers per selected country and updates the dial prefix", async () => {
    const fetch = mockFetch().mockResolvedValue(jsonResponse(savedProfile()));
    const user = userEvent.setup();
    render(<ProfileForm />);

    const select = screen.getByLabelText("Country");
    const phone = screen.getByLabelText("Phone number") as HTMLInputElement;

    await user.selectOptions(select, "NG");
    expect(screen.getByText("+234")).toBeTruthy();
    expect(phone.placeholder).toBe("0801 234 5678");

    await user.type(phone, "12345");
    await user.tab();
    expect(screen.getByText(/valid Nigeria phone number/)).toBeTruthy();

    // Switching country re-checks the entered number against the new plan.
    await user.selectOptions(select, "GH");
    expect(screen.getByText("+233")).toBeTruthy();
    expect(phone.placeholder).toBe("024 123 4567");
    expect(screen.getByText(/valid Ghana phone number/)).toBeTruthy();

    await user.clear(phone);
    await user.type(phone, "024 123 4567");
    await user.tab();
    expect(screen.queryByText(/valid Ghana phone number/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save and continue" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Profile saved" })).toBeTruthy();
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("/api/v1/profile");
    expect(init).toMatchObject({ method: "PATCH" });
    expect(JSON.parse(init.body as string)).toEqual({
      countryCode: "GH",
      phone: "024 123 4567",
    });
  });

  it("shows saved details with a dashboard link and lets the user edit again", async () => {
    const fetch = mockFetch().mockResolvedValue(
      jsonResponse(
        savedProfile({
          countryCode: "GH",
          countryName: "Ghana",
          phone: "024 123 4567",
          phoneE164: "+233241234567",
        }),
      ),
    );
    const user = userEvent.setup();
    render(<ProfileForm />);

    await user.selectOptions(screen.getByLabelText("Country"), "GH");
    await user.type(screen.getByLabelText("Phone number"), "024 123 4567");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Profile saved" })).toBeTruthy();
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Ghana")).toBeTruthy();
    expect(screen.getByText("024 123 4567")).toBeTruthy();
    expect(screen.getByText("+233241234567")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Go to dashboard" }).getAttribute("href"),
    ).toBe("/dashboard");

    await user.click(screen.getByRole("button", { name: "Edit details" }));
    expect(
      screen.getByRole("heading", { name: "Set up your profile" }),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("Country") as HTMLSelectElement).value,
    ).toBe("GH");
    expect(
      (screen.getByLabelText("Phone number") as HTMLInputElement).value,
    ).toBe("024 123 4567");
  });

  it("shows server field errors, expired-session errors and network failures", async () => {
    mockFetch()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Please check the highlighted fields.",
              fields: {
                phone: "Enter a valid Nigeria phone number, such as 0801 234 5678.",
              },
            },
          },
          400,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: "UNAUTHORIZED", message: "Sign in to continue." } },
          401,
        ),
      )
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const user = userEvent.setup();
    render(<ProfileForm />);

    await user.selectOptions(screen.getByLabelText("Country"), "NG");
    await user.type(screen.getByLabelText("Phone number"), "08012345678");

    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Please check the highlighted fields.",
      );
    });
    expect(
      screen.getByText(
        "Enter a valid Nigeria phone number, such as 0801 234 5678.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Profile saved" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Your session has expired",
      );
    });

    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "We couldn't reach PaySplit",
      );
    });
  });

  it("loads and updates an existing complete profile", async () => {
    const fetch = mockFetch().mockResolvedValue(
      jsonResponse(
        savedProfile({
          countryCode: "KE",
          countryName: "Kenya",
          phone: "0712 345 678",
          phoneE164: "+254712345678",
        }),
      ),
    );
    const user = userEvent.setup();
    render(
      <ProfileForm
        initialCountryCode="NG"
        initialPhone="08012345678"
        initialComplete
      />,
    );

    expect(screen.getByRole("heading", { name: "Profile details" })).toBeTruthy();
    const country = screen.getByLabelText("Country") as HTMLSelectElement;
    const phone = screen.getByLabelText("Phone number") as HTMLInputElement;
    expect(country.value).toBe("NG");
    expect(phone.value).toBe("08012345678");

    await user.selectOptions(country, "KE");
    await user.clear(phone);
    await user.type(phone, "0712 345 678");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain(
        "Profile saved. Your country and phone number are up to date.",
      );
    });
    expect(screen.getByRole("heading", { name: "Profile details" })).toBeTruthy();
    expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toEqual({
      countryCode: "KE",
      phone: "0712 345 678",
    });
  });
});
