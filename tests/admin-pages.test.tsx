// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminForgotPasswordForm } from "@/components/admin/admin-forgot-password-form";
import { AdminProfileForm } from "@/components/admin/admin-profile-form";
import { AdminSignInForm } from "@/components/admin/admin-sign-in-form";
import AdminAuthLayout from "@/app/admin/(auth)/layout";
import AdminForgotPasswordPage from "@/app/admin/(auth)/forgot-password/page";
import AdminResetPasswordPage from "@/app/admin/(auth)/reset-password/page";
import AdminSignInPage from "@/app/admin/(auth)/sign-in/page";

const push = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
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

afterEach(() => {
  cleanup();
  push.mockReset();
  refresh.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("admin auth pages", () => {
  it("renders the admin sign-in page inside the admin auth shell", () => {
    render(
      <AdminAuthLayout>
        <AdminSignInPage />
      </AdminAuthLayout>,
    );

    expect(
      screen.getByRole("heading", { name: "Admin sign in" }),
    ).toBeTruthy();
    expect(screen.getByText("Admin console")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href"),
    ).toBe("/admin/forgot-password");
    expect(
      screen
        .getByRole("link", { name: "Go to customer sign in" })
        .getAttribute("href"),
    ).toBe("/sign-in");
  });

  it("renders the admin forgot password page", () => {
    render(<AdminForgotPasswordPage />);
    expect(
      screen.getByRole("heading", { name: "Reset your admin password" }),
    ).toBeTruthy();
  });

  it("renders the admin reset password states", async () => {
    const { unmount } = render(
      await AdminResetPasswordPage({
        searchParams: Promise.resolve({}),
      }),
    );
    expect(
      screen.getByRole("heading", { name: "Open the link from your email" }),
    ).toBeTruthy();
    expectedAdminResetBackLinks();
    unmount();

    render(
      await AdminResetPasswordPage({
        searchParams: Promise.resolve({ token: "abc" }),
      }),
    );
    expect(
      screen.getByRole("heading", { name: "Choose a new password" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Back to sign in" })
        .getAttribute("href"),
    ).toBe("/admin/sign-in");
  });

  it("renders the expired admin reset link state", async () => {
    render(
      await AdminResetPasswordPage({
        searchParams: Promise.resolve({ error: "INVALID_TOKEN" }),
      }),
    );
    expect(
      screen.getByRole("heading", { name: "This reset link can't be used" }),
    ).toBeTruthy();
    expectedAdminResetBackLinks();
  });
});

function expectedAdminResetBackLinks() {
  expect(
    screen
      .getAllByRole("link", { name: "Back to sign in" })
      .every((link) => link.getAttribute("href") === "/admin/sign-in"),
  ).toBe(true);
  expect(
    screen
      .getByRole("link", { name: "Request a new link" })
      .getAttribute("href"),
  ).toBe("/admin/forgot-password");
}

describe("AdminSignInForm", () => {
  it("submits admin credentials and routes to the admin console", async () => {
    const fetchMock = mockFetch().mockResolvedValue(
      jsonResponse({
        data: {
          user: {
            id: "admin-1",
            email: "admin@paysplit.test",
            firstName: "Ada",
            lastName: "Admin",
            role: "admin",
          },
        },
      }),
    );
    const user = userEvent.setup();
    render(<AdminSignInForm />);

    await user.type(screen.getByLabelText("Work email"), "admin@paysplit.test");
    await user.type(screen.getByLabelText("Password"), "AdminPass123!");
    await user.click(screen.getByRole("button", { name: "Sign in to admin" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/admin/auth/sign-in",
      expect.objectContaining({ method: "POST" }),
    );
    expect(push).toHaveBeenCalledWith("/admin");
  });

  it("shows a clear error when the credentials are not an admin account", async () => {
    mockFetch().mockResolvedValue(
      jsonResponse(
        {
          error: {
            code: "INVALID_CREDENTIALS",
            message: "That email and password don't match.",
          },
        },
        401,
      ),
    );
    const user = userEvent.setup();
    render(<AdminSignInForm />);

    await user.type(screen.getByLabelText("Work email"), "user@paysplit.test");
    await user.type(screen.getByLabelText("Password"), "Password123!");
    await user.click(screen.getByRole("button", { name: "Sign in to admin" }));

    expect(
      (await screen.findByRole("alert")).textContent,
    ).toContain("don't match an admin account");
    expect(push).not.toHaveBeenCalled();
  });

  it("validates the fields before sending a request", async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();
    render(<AdminSignInForm />);

    await user.click(screen.getByRole("button", { name: "Sign in to admin" }));

    expect(await screen.findByText("Email is required")).toBeTruthy();
    expect(screen.getByText("Password is required")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("AdminForgotPasswordForm", () => {
  it("submits the admin reset request and shows the generic confirmation", async () => {
    const fetchMock = mockFetch().mockResolvedValue(
      jsonResponse({ data: { sent: true } }),
    );
    const user = userEvent.setup();
    render(<AdminForgotPasswordForm />);

    await user.type(
      screen.getByLabelText("Work email"),
      "admin@paysplit.test",
    );
    await user.click(screen.getByRole("button", { name: "Send reset link" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/admin/auth/forgot-password",
      expect.objectContaining({ method: "POST" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Check your inbox" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Back to admin sign in" })
        .getAttribute("href"),
    ).toBe("/admin/sign-in");
  });
});

describe("AdminProfileForm", () => {
  it("renders the admin profile with a read-only email", () => {
    render(
      <AdminProfileForm
        initialFirstName="Ada"
        initialLastName="Admin"
        initialPhone="+2348012345678"
        email="admin@paysplit.test"
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Admin profile" }),
    ).toBeTruthy();
    const email = screen.getByLabelText("Email") as HTMLInputElement;
    expect(email.value).toBe("admin@paysplit.test");
    expect(email.disabled).toBe(true);
    expect((screen.getByLabelText("First name") as HTMLInputElement).value).toBe(
      "Ada",
    );
  });

  it("validates the phone and saves profile changes", async () => {
    const fetchMock = mockFetch().mockResolvedValue(
      jsonResponse({
        data: {
          profile: {
            userId: "admin-1",
            firstName: "Grace",
            lastName: "Hopper",
            email: "admin@paysplit.test",
            phone: "+2348023456789",
            role: "admin",
            emailVerified: true,
          },
        },
      }),
    );
    const user = userEvent.setup();
    render(
      <AdminProfileForm
        initialFirstName="Ada"
        initialLastName="Admin"
        initialPhone=""
        email="admin@paysplit.test"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText("Phone number is required")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Phone number"), "+234 802 345 6789");
    await user.clear(screen.getByLabelText("First name"));
    await user.type(screen.getByLabelText("First name"), "Grace");
    await user.clear(screen.getByLabelText("Last name"));
    await user.type(screen.getByLabelText("Last name"), "Hopper");
    await user.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/admin/profile");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({
      firstName: "Grace",
      lastName: "Hopper",
      phone: "+2348023456789",
    });
    expect(await screen.findByText("Admin profile updated.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });
});
