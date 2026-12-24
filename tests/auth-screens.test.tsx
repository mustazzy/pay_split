// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { RegisterForm } from "@/components/auth/register-form";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { SignInForm } from "@/components/auth/sign-in-form";
import { VerifyEmailView } from "@/components/auth/verify-email-view";

const push = vi.fn();
const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
}));

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json", ...init.headers },
  });
}

function mockFetch() {
  const fn = vi.fn();
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => {
  push.mockReset();
  refresh.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("register screen", () => {
  it("shows password rules and validates required fields before calling the API", async () => {
    const fetch = mockFetch();
    const user = userEvent.setup();
    render(<RegisterForm />);

    expect(screen.getByText("Password must have")).toBeTruthy();
    expect(screen.getByText("At least 8 characters")).toBeTruthy();
    expect(screen.getByText("No more than 128 characters")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(screen.getByText("First name is required")).toBeTruthy();
    expect(screen.getByText("Last name is required")).toBeTruthy();
    expect(screen.getByText("Email is required")).toBeTruthy();
    expect(screen.getByText("Password is required")).toBeTruthy();
    expect(screen.getByText("Confirm your password")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("validates email format, password length and confirmation inline, and toggles password visibility", async () => {
    mockFetch();
    const user = userEvent.setup();
    render(<RegisterForm />);

    const email = screen.getByLabelText("Email address");
    await user.type(email, "not-an-email");
    await user.tab();
    expect(screen.getByText("Enter a valid email address")).toBeTruthy();

    const password = screen.getByLabelText("Password");
    const confirm = screen.getByLabelText("Confirm password");
    expect(password.getAttribute("type")).toBe("password");
    await user.click(screen.getAllByRole("button", { name: "Show password" })[0]);
    expect(password.getAttribute("type")).toBe("text");

    await user.type(password, "short");
    await user.type(confirm, "short");
    expect(screen.getByText("Passwords match")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByText("Password must be at least 8 characters")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();

    await user.clear(password);
    await user.type(password, "Password123!");
    await user.clear(confirm);
    await user.type(confirm, "Password124!");
    expect(screen.getByText("Passwords do not match yet")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByText("Passwords do not match")).toBeTruthy();
  });

  it("submits valid details and shows the check-your-inbox state", async () => {
    const fetch = mockFetch().mockResolvedValue(
      jsonResponse({ data: { message: "Check your inbox" } }),
    );
    const user = userEvent.setup();
    render(<RegisterForm />);

    await user.type(screen.getByLabelText("First name"), "Ada");
    await user.type(screen.getByLabelText("Last name"), "Lovelace");
    await user.type(screen.getByLabelText("Email address"), "Ada@Example.com");
    await user.type(screen.getByLabelText("Password"), "Password123!");
    await user.type(screen.getByLabelText("Confirm password"), "Password123!");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() => {
      expect(screen.getByText("Check your inbox")).toBeTruthy();
    });
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/auth/register",
      expect.objectContaining({ method: "POST" }),
    );
    const call = fetch.mock.calls[0];
    const sent = JSON.parse(call[1].body as string);
    expect(sent).toMatchObject({
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@example.com",
      password: "Password123!",
      confirmPassword: "Password123!",
    });
    expect(screen.getByText("ada@example.com")).toBeTruthy();
    const resendLink = screen.getByRole("link", {
      name: "Didn't get it? Resend email",
    });
    expect(resendLink.getAttribute("href")).toBe(
      "/verify-email?email=ada%40example.com",
    );
  });

  it("shows server field errors and network failures", async () => {
    mockFetch()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Please check the highlighted fields.",
              fields: { email: "Email is already registered" },
            },
          },
          { status: 400 },
        ),
      )
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const user = userEvent.setup();
    render(<RegisterForm />);

    await user.type(screen.getByLabelText("First name"), "Ada");
    await user.type(screen.getByLabelText("Last name"), "Lovelace");
    await user.type(screen.getByLabelText("Email address"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "Password123!");
    await user.type(screen.getByLabelText("Confirm password"), "Password123!");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Please check the highlighted fields.",
      );
    });
    expect(screen.getByText("Email is already registered")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "We couldn't reach PaySplit",
      );
    });
  });
});

describe("sign-in screen", () => {
  it("validates required fields and shows a generic error for bad credentials", async () => {
    const fetch = mockFetch().mockResolvedValue(
      jsonResponse(
        { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" },
        { status: 401 },
      ),
    );
    const user = userEvent.setup();
    render(<SignInForm />);

    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByText("Email is required")).toBeTruthy();
    expect(screen.getByText("Password is required")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Email address"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "WrongPass123!");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "That email and password don't match",
      );
    });
    expect(push).not.toHaveBeenCalled();
  });

  it("routes to the dashboard after a successful sign-in", async () => {
    const fetch = mockFetch().mockResolvedValue(
      jsonResponse({ token: "session-token", user: { id: "u1" } }),
    );
    const user = userEvent.setup();
    render(<SignInForm />);

    await user.type(screen.getByLabelText("Email address"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "Password123!");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith("/dashboard");
    });
    expect(refresh).toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledWith(
      "/api/auth/sign-in/email",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("redirects to a safe next path after sign-in", async () => {
    mockFetch().mockResolvedValue(
      jsonResponse({ token: "session-token", user: { id: "u1" } }),
    );
    const user = userEvent.setup();
    render(<SignInForm redirectTo="/onboarding/profile" />);

    await user.type(screen.getByLabelText("Email address"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "Password123!");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith("/onboarding/profile");
    });
  });

  it("falls back to the dashboard for unsafe redirect targets", async () => {
    mockFetch().mockResolvedValue(
      jsonResponse({ token: "session-token", user: { id: "u1" } }),
    );
    const user = userEvent.setup();
    render(<SignInForm redirectTo="https://evil.example/steal" />);

    await user.type(screen.getByLabelText("Email address"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "Password123!");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith("/dashboard");
    });
  });

  it("explains unverified email and lets the user resend verification", async () => {
    const fetch = mockFetch()
      .mockResolvedValueOnce(
        jsonResponse(
          { code: "EMAIL_NOT_VERIFIED", message: "Email not verified" },
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({ status: true }, { status: 200 }),
      );
    const user = userEvent.setup();
    render(<SignInForm />);

    await user.type(screen.getByLabelText("Email address"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "Password123!");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(screen.getByText(/isn't verified yet/)).toBeTruthy();
    });
    expect(screen.getByRole("link", { name: "Open verification page" }).getAttribute("href")).toBe(
      "/verify-email?email=ada%40example.com",
    );

    await user.click(
      screen.getByRole("button", { name: "Resend verification email" }),
    );
    await waitFor(() => {
      expect(
        screen.getByText("A fresh verification link is on its way. Check your inbox."),
      ).toBeTruthy();
    });
    const resendCall = fetch.mock.calls[1];
    expect(resendCall[0]).toBe("/api/auth/send-verification-email");
    expect(JSON.parse(resendCall[1].body as string)).toMatchObject({
      email: "ada@example.com",
      callbackURL: "/verify-email?verified=1",
    });
  });

  it("shows a rate-limit message when sign-in is throttled", async () => {
    mockFetch().mockResolvedValue(
      jsonResponse({ message: "Too many requests" }, { status: 429 }),
    );
    const user = userEvent.setup();
    render(<SignInForm />);

    await user.type(screen.getByLabelText("Email address"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "Password123!");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Too many sign-in attempts",
      );
    });
  });
});

describe("forgot password screen", () => {
  it("validates email and shows a generic sent confirmation", async () => {
    const fetch = mockFetch().mockResolvedValue(
      jsonResponse({ status: true }),
    );
    const user = userEvent.setup();
    render(<ForgotPasswordForm />);

    await user.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(screen.getByText("Email is required")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Email address"), "bad-email");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(screen.getByText("Enter a valid email address")).toBeTruthy();

    await user.clear(screen.getByLabelText("Email address"));
    await user.type(screen.getByLabelText("Email address"), "ada@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));

    await waitFor(() => {
      expect(screen.getByText("Check your inbox")).toBeTruthy();
    });
    expect(screen.getByText("ada@example.com")).toBeTruthy();
    const sentCall = fetch.mock.calls[0];
    expect(sentCall[0]).toBe("/api/auth/request-password-reset");
    expect(JSON.parse(sentCall[1].body as string)).toMatchObject({
      email: "ada@example.com",
      redirectTo: `${window.location.origin}/reset-password`,
    });

    await user.click(screen.getByRole("button", { name: "Use a different email" }));
    expect(screen.getByRole("button", { name: "Send reset link" })).toBeTruthy();
  });

  it("shows an error when the request fails", async () => {
    mockFetch().mockRejectedValue(new TypeError("offline"));
    const user = userEvent.setup();
    render(<ForgotPasswordForm />);

    await user.type(screen.getByLabelText("Email address"), "ada@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "We couldn't reach PaySplit",
      );
    });
  });
});

describe("reset password screen", () => {
  it("validates the new password and confirmation before submitting", async () => {
    mockFetch();
    const user = userEvent.setup();
    render(<ResetPasswordForm token="reset-token" />);

    await user.click(screen.getByRole("button", { name: "Update password" }));
    expect(screen.getByText("Password is required")).toBeTruthy();
    expect(screen.getByText("Confirm your password")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("New password"), "short");
    await user.type(screen.getByLabelText("Confirm new password"), "other");
    expect(screen.getByText("Passwords do not match yet")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Update password" }));
    expect(screen.getByText("Password must be at least 8 characters")).toBeTruthy();
  });

  it("submits the token and new password, then shows the success state", async () => {
    const fetch = mockFetch().mockResolvedValue(
      jsonResponse({ status: true }),
    );
    const user = userEvent.setup();
    render(<ResetPasswordForm token="reset-token" />);

    await user.type(screen.getByLabelText("New password"), "NewPassword123!");
    await user.type(screen.getByLabelText("Confirm new password"), "NewPassword123!");
    expect(screen.getByText("Passwords match")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() => {
      expect(screen.getByText("Password updated")).toBeTruthy();
    });
    const call = fetch.mock.calls[0];
    expect(call[0]).toBe("/api/auth/reset-password");
    expect(JSON.parse(call[1].body as string)).toEqual({
      newPassword: "NewPassword123!",
      token: "reset-token",
    });
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(
      "/sign-in",
    );
  });

  it("shows the invalid-link state for an expired or used token", async () => {
    mockFetch().mockResolvedValue(
      jsonResponse({ code: "INVALID_TOKEN", message: "Invalid token" }, { status: 400 }),
    );
    const user = userEvent.setup();
    render(<ResetPasswordForm token="stale-token" />);

    await user.type(screen.getByLabelText("New password"), "NewPassword123!");
    await user.type(screen.getByLabelText("Confirm new password"), "NewPassword123!");
    await user.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() => {
      expect(screen.getByText("This reset link can't be used")).toBeTruthy();
    });
    expect(screen.getByRole("link", { name: "Request a new link" }).getAttribute("href")).toBe(
      "/forgot-password",
    );
  });
});

describe("verify email screen", () => {
  it("shows the verified state with post-verification routing options", () => {
    render(<VerifyEmailView verified />);
    expect(screen.getByText("Email verified")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Continue to profile setup" })
        .getAttribute("href"),
    ).toBe("/sign-in?next=/onboarding/profile");
    expect(
      screen
        .getByRole("link", { name: "Sign in to your dashboard" })
        .getAttribute("href"),
    ).toBe("/sign-in");
  });

  it("explains expired and invalid verification links", () => {
    render(<VerifyEmailView error="TOKEN_EXPIRED" initialEmail="ada@example.com" />);
    expect(screen.getByText(/verification link has expired/)).toBeTruthy();
    expect(
      (screen.getByLabelText("Email address") as HTMLInputElement).value,
    ).toBe("ada@example.com");

    cleanup();
    render(<VerifyEmailView error="INVALID_TOKEN" />);
    expect(screen.getByText(/isn't valid/)).toBeTruthy();
  });

  it("resends the verification email and handles rate limits with a cooldown", async () => {
    const fetch = mockFetch()
      .mockResolvedValueOnce(jsonResponse({ status: true }))
      .mockResolvedValueOnce(
        jsonResponse(
          { message: "Too many requests" },
          { status: 429, headers: { "x-retry-after": "45" } },
        ),
      );
    const user = userEvent.setup();
    render(<VerifyEmailView initialEmail="ada@example.com" />);

    await user.click(
      screen.getByRole("button", { name: "Resend verification email" }),
    );
    await waitFor(() => {
      expect(
        screen.getByText(/a new link is on its way/),
      ).toBeTruthy();
    });
    expect(fetch.mock.calls[0][0]).toBe("/api/auth/send-verification-email");
    expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toEqual({
      email: "ada@example.com",
      callbackURL: "/verify-email?verified=1",
    });

    await user.click(
      screen.getByRole("button", { name: "Resend verification email" }),
    );
    await waitFor(() => {
      expect(screen.getByText("Too many requests. Try again in 45 seconds.")).toBeTruthy();
    });
    const cooldownButton = screen.getByRole("button", {
      name: "Try again in 45s",
    }) as HTMLButtonElement;
    expect(cooldownButton.disabled).toBe(true);
  });
});
