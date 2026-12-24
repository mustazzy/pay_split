// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProfileForm } from "@/components/onboarding/profile-form";
import { ExpectedSalaryCard } from "@/components/settings/expected-salary-card";
import { NotificationPreferencesCard } from "@/components/settings/notification-preferences-card";
import { SecurityPasswordCard } from "@/components/settings/security-password-card";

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

function savedProfileResponse(overrides: Record<string, unknown> = {}) {
  return jsonResponse({
    data: {
      profile: {
        countryCode: "GH",
        countryName: "Ghana",
        phone: "024 123 4567",
        phoneE164: "+233241234567",
        expectedSalaryDay: 25,
        nextExpectedSalaryDate: "2026-12-25",
        kycStatus: "approved",
        notifySalaryReceived: true,
        notifySplitSummary: true,
        notifyReceipts: false,
        complete: true,
        ...overrides,
      },
    },
  });
}

function salaryDayResponse(day: number | null, next: string | null) {
  return jsonResponse({
    data: {
      profile: {
        countryCode: "NG",
        expectedSalaryDay: day,
        nextExpectedSalaryDate: next,
      },
    },
  });
}

afterEach(() => {
  cleanup();
  refresh.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ProfileForm settings variant", () => {
  it("renders as a section, saves changes in place, and keeps the form visible", async () => {
    const fetchMock = mockFetch().mockResolvedValue(savedProfileResponse());
    const user = userEvent.setup();
    render(
      <ProfileForm
        variant="settings"
        initialCountryCode="NG"
        initialPhone="08012345678"
        initialComplete
      />,
    );

    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Profile details", level: 2 }),
    ).toBeTruthy();
    expect(
      screen.getByText(/Changing these details can change which identity checks apply/),
    ).toBeTruthy();
    const country = screen.getByLabelText("Country") as HTMLSelectElement;
    const phone = screen.getByLabelText("Phone number") as HTMLInputElement;
    expect(country.value).toBe("NG");
    expect(phone.value).toBe("08012345678");

    await user.selectOptions(country, "GH");
    await user.clear(phone);
    await user.type(phone, "024 123 4567");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain(
        "Profile saved.",
      );
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/profile");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "PATCH" });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      countryCode: "GH",
      phone: "024 123 4567",
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("heading", { name: "Profile details", level: 2 }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "Profile saved" }),
    ).toBeNull();
  });

  it("keeps incomplete settings profiles on the form after saving", async () => {
    mockFetch().mockResolvedValue(
      savedProfileResponse({
        countryCode: "NG",
        countryName: "Nigeria",
        phone: "0801 234 5678",
        phoneE164: "+2348012345678",
      }),
    );
    const user = userEvent.setup();
    render(<ProfileForm variant="settings" />);

    expect(
      screen.getByRole("heading", { name: "Profile details", level: 2 }),
    ).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("Country"), "NG");
    await user.type(screen.getByLabelText("Phone number"), "0801 234 5678");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain(
        "Profile saved.",
      );
    });
    expect(
      screen.queryByRole("heading", { name: "Profile saved" }),
    ).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Profile details", level: 2 }),
    ).toBeTruthy();
  });
});

describe("ExpectedSalaryCard", () => {
  it("shows the next expected date, saves a new day, and can clear it", async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(salaryDayResponse(28, "2026-12-28"))
      .mockResolvedValueOnce(salaryDayResponse(null, null));
    const user = userEvent.setup();
    render(
      <ExpectedSalaryCard initialDay={25} initialNextDate="2026-12-25" />,
    );

    expect(
      screen.getByRole("heading", { name: "Expected salary date" }),
    ).toBeTruthy();
    expect(screen.getByText("25 Dec 2026")).toBeTruthy();
    expect(
      screen.getByText(/It never confirms a salary payment or starts a split/),
    ).toBeTruthy();
    const input = screen.getByLabelText(
      "Day of the month",
    ) as HTMLInputElement;
    expect(input.value).toBe("25");

    await user.clear(input);
    await user.type(input, "28");
    await user.click(screen.getByRole("button", { name: "Save date" }));

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain(
        "Expected salary date saved.",
      );
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/v1/profile/expected-salary-date",
    );
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "PATCH",
      headers: { "content-type": "application/json" },
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      expectedSalaryDay: 28,
    });
    expect(screen.getByText("28 Dec 2026")).toBeTruthy();
    expect(input.value).toBe("28");

    await user.click(screen.getByRole("button", { name: "Clear date" }));
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain(
        "Expected salary date cleared.",
      );
    });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toEqual({
      expectedSalaryDay: null,
    });
    expect(screen.getByText("Not set")).toBeTruthy();
    expect(input.value).toBe("");
    expect(
      screen.queryByRole("button", { name: "Clear date" }),
    ).toBeNull();
  });

  it("validates the day locally before calling the API", async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();
    render(<ExpectedSalaryCard initialDay={null} initialNextDate={null} />);

    expect(screen.getByText("Not set")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Clear date" }),
    ).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save date" }));
    expect(screen.getByRole("alert").textContent).toContain(
      "Please check the highlighted fields.",
    );
    expect(
      document.getElementById("expectedSalaryDay-error")?.textContent,
    ).toBe("Enter a day between 1 and 31");
    expect(fetchMock).not.toHaveBeenCalled();

    const input = screen.getByLabelText(
      "Day of the month",
    ) as HTMLInputElement;
    await user.type(input, "32");
    await user.click(screen.getByRole("button", { name: "Save date" }));
    expect(
      document.getElementById("expectedSalaryDay-error")?.textContent,
    ).toBe("Expected salary day must be between 1 and 31");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows field, session and network failures", async () => {
    mockFetch()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Please check the highlighted fields.",
              fields: {
                expectedSalaryDay:
                  "Expected salary day must be between 1 and 31",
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
    render(
      <ExpectedSalaryCard initialDay={10} initialNextDate="2026-12-10" />,
    );

    const save = screen.getByRole("button", { name: "Save date" });
    await user.click(save);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Please check the highlighted fields.",
      );
    });
    expect(
      document.getElementById("expectedSalaryDay-error")?.textContent,
    ).toBe("Expected salary day must be between 1 and 31");

    await user.click(save);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Your session has expired",
      );
    });

    await user.click(save);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "We couldn't reach PaySplit",
      );
    });
  });
});

describe("NotificationPreferencesCard", () => {
  it("saves selected optional email preferences with an always-on notice", async () => {
    const fetchMock = mockFetch().mockResolvedValue(
      jsonResponse({
        data: {
          profile: {
            notifySalaryReceived: false,
            notifySplitSummary: true,
            notifyReceipts: false,
          },
        },
      }),
    );
    const user = userEvent.setup();
    render(
      <NotificationPreferencesCard
        initial={{
          notifySalaryReceived: true,
          notifySplitSummary: true,
          notifyReceipts: true,
        }}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Email preferences" }),
    ).toBeTruthy();
    expect(
      screen.getByText(/These service messages cannot be turned off/),
    ).toBeTruthy();

    const salary = screen.getByRole("checkbox", {
      name: "Salary received",
    }) as HTMLInputElement;
    const summary = screen.getByRole("checkbox", {
      name: "Monthly split summary",
    }) as HTMLInputElement;
    const receipts = screen.getByRole("checkbox", {
      name: "Receipts",
    }) as HTMLInputElement;
    expect(salary.checked).toBe(true);
    expect(summary.checked).toBe(true);
    expect(receipts.checked).toBe(true);

    await user.click(salary);
    await user.click(receipts);
    expect(salary.checked).toBe(false);
    expect(summary.checked).toBe(true);
    expect(receipts.checked).toBe(false);

    await user.click(
      screen.getByRole("button", { name: "Save preferences" }),
    );

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain(
        "Notification preferences saved.",
      );
    });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/profile/notifications");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "PATCH" });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      notifySalaryReceived: false,
      notifySplitSummary: true,
      notifyReceipts: false,
    });
  });

  it("shows session, server and network failures", async () => {
    mockFetch()
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: "UNAUTHORIZED", message: "Sign in to continue." } },
          401,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Please check the highlighted fields.",
            },
          },
          400,
        ),
      )
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const user = userEvent.setup();
    render(
      <NotificationPreferencesCard
        initial={{
          notifySalaryReceived: true,
          notifySplitSummary: true,
          notifyReceipts: true,
        }}
      />,
    );

    const save = screen.getByRole("button", { name: "Save preferences" });
    await user.click(save);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Your session has expired",
      );
    });

    await user.click(save);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Please check the highlighted fields.",
      );
    });

    await user.click(save);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "We couldn't reach PaySplit",
      );
    });
  });
});

describe("SecurityPasswordCard", () => {
  it("validates required and matching password fields and toggles visibility", async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();
    render(<SecurityPasswordCard />);

    expect(
      screen.getByRole("heading", { name: "Change password" }),
    ).toBeTruthy();
    expect(
      (
        screen.getByRole("checkbox", {
          name: "Sign out other devices",
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(screen.getByText("At least 8 characters")).toBeTruthy();

    const current = screen.getByLabelText(
      "Current password",
    ) as HTMLInputElement;
    const newPassword = screen.getByLabelText(
      "New password",
    ) as HTMLInputElement;
    const confirm = screen.getByLabelText(
      "Confirm new password",
    ) as HTMLInputElement;

    expect(current.type).toBe("password");
    await user.click(screen.getAllByRole("button", { name: "Show password" })[0]);
    expect(current.type).toBe("text");
    await user.click(screen.getAllByRole("button", { name: "Hide password" })[0]);
    expect(current.type).toBe("password");

    await user.click(screen.getByRole("button", { name: "Update password" }));
    expect(screen.getByRole("alert").textContent).toContain(
      "Please check the highlighted fields.",
    );
    expect(
      document.getElementById("currentPassword-error")?.textContent,
    ).toBe("Current password is required");
    expect(document.getElementById("newPassword-error")?.textContent).toBe(
      "New password is required",
    );
    expect(document.getElementById("confirmPassword-error")?.textContent).toBe(
      "Confirm your new password",
    );
    expect(fetchMock).not.toHaveBeenCalled();

    await user.type(current, "Password123!");
    await user.type(newPassword, "short");
    await user.type(confirm, "short");
    await user.click(screen.getByRole("button", { name: "Update password" }));
    expect(document.getElementById("newPassword-error")?.textContent).toBe(
      "Password must be at least 8 characters",
    );
    expect(fetchMock).not.toHaveBeenCalled();

    await user.clear(newPassword);
    await user.type(newPassword, "NewPassword456!");
    await user.clear(confirm);
    await user.type(confirm, "NewPassword457!");
    await user.click(screen.getByRole("button", { name: "Update password" }));
    expect(document.getElementById("confirmPassword-error")?.textContent).toBe(
      "Passwords do not match",
    );
    expect(screen.getByText("Passwords do not match yet")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("changes the password with other sessions revoked by default", async () => {
    const fetchMock = mockFetch().mockResolvedValue(
      jsonResponse({ data: { changed: true, otherSessionsRevoked: true } }),
    );
    const user = userEvent.setup();
    render(<SecurityPasswordCard />);

    const current = screen.getByLabelText(
      "Current password",
    ) as HTMLInputElement;
    const newPassword = screen.getByLabelText(
      "New password",
    ) as HTMLInputElement;
    const confirm = screen.getByLabelText(
      "Confirm new password",
    ) as HTMLInputElement;
    await user.type(current, "Password123!");
    await user.type(newPassword, "NewPassword456!");
    await user.type(confirm, "NewPassword456!");
    expect(screen.getByText("Passwords match")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Update password" }));
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain(
        "Password updated. Other devices have been signed out.",
      );
    });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/profile/password");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "POST" });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      currentPassword: "Password123!",
      newPassword: "NewPassword456!",
      confirmPassword: "NewPassword456!",
      revokeOtherSessions: true,
    });
    expect(current.value).toBe("");
    expect(newPassword.value).toBe("");
    expect(confirm.value).toBe("");
  });

  it("keeps other sessions when the user opts out of signing them out", async () => {
    const fetchMock = mockFetch().mockResolvedValue(
      jsonResponse({ data: { changed: true, otherSessionsRevoked: false } }),
    );
    const user = userEvent.setup();
    render(<SecurityPasswordCard />);

    const checkbox = screen.getByRole("checkbox", {
      name: "Sign out other devices",
    }) as HTMLInputElement;
    await user.click(checkbox);
    expect(checkbox.checked).toBe(false);

    await user.type(screen.getByLabelText("Current password"), "Password123!");
    await user.type(screen.getByLabelText("New password"), "NewPassword456!");
    await user.type(
      screen.getByLabelText("Confirm new password"),
      "NewPassword456!",
    );
    await user.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain(
        "Password updated. Other devices stay signed in.",
      );
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      currentPassword: "Password123!",
      newPassword: "NewPassword456!",
      confirmPassword: "NewPassword456!",
      revokeOtherSessions: false,
    });
  });

  it("shows invalid password, rate limit, session and network failures", async () => {
    mockFetch()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "INVALID_PASSWORD",
              message: "Current password is incorrect.",
              fields: { currentPassword: "Current password is incorrect" },
            },
          },
          400,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "RATE_LIMITED",
              message:
                "Too many password attempts. Please wait a moment and try again.",
            },
          },
          429,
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
    render(<SecurityPasswordCard />);

    await user.type(screen.getByLabelText("Current password"), "Wrong123!");
    await user.type(screen.getByLabelText("New password"), "NewPassword456!");
    await user.type(
      screen.getByLabelText("Confirm new password"),
      "NewPassword456!",
    );
    const submit = screen.getByRole("button", { name: "Update password" });

    await user.click(submit);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Current password is incorrect.",
      );
    });
    expect(
      document.getElementById("currentPassword-error")?.textContent,
    ).toBe("Current password is incorrect");

    await user.click(submit);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Too many password attempts.",
      );
    });

    await user.click(submit);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Your session has expired",
      );
    });

    await user.click(submit);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "We couldn't reach PaySplit",
      );
    });
  });
});
