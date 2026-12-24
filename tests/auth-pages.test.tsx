// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
import AuthLayout from "@/app/(auth)/layout";
import ForgotPasswordPage from "@/app/(auth)/forgot-password/page";
import RegisterPage from "@/app/(auth)/register/page";
import ResetPasswordTokenPage from "@/app/(auth)/reset-password/[token]/page";
import ResetPasswordPage from "@/app/(auth)/reset-password/page";
import SignInPage from "@/app/(auth)/sign-in/page";
import VerifyEmailPage from "@/app/(auth)/verify-email/page";

afterEach(cleanup);

describe("auth page routes", () => {
  it("renders the register page inside the auth shell", () => {
    render(
      <AuthLayout>
        <RegisterPage />
      </AuthLayout>,
    );
    expect(screen.getByRole("heading", { name: "Create your account" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "PaySplit home" })[0].getAttribute("href")).toBe("/");
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in");
  });

  it("renders the sign-in page", async () => {
    render(
      await SignInPage({
        searchParams: Promise.resolve({}),
      }),
    );
    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Create an account" }).getAttribute("href")).toBe(
      "/register",
    );
  });

  it("passes a sanitised next path to the sign-in form", async () => {
    const element = await SignInPage({
      searchParams: Promise.resolve({ next: "/onboarding/profile" }),
    });
    render(element);
    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeTruthy();
  });

  it("renders the forgot password page", () => {
    render(<ForgotPasswordPage />);
    expect(screen.getByRole("heading", { name: "Reset your password" })).toBeTruthy();
  });

  it("renders the reset link missing page when no token is present", async () => {
    render(
      await ResetPasswordPage({
        searchParams: Promise.resolve({}),
      }),
    );
    expect(screen.getByRole("heading", { name: "Open the link from your email" })).toBeTruthy();
  });

  it("renders the reset form when Better Auth redirects with a token", async () => {
    render(
      await ResetPasswordPage({
        searchParams: Promise.resolve({ token: "abc" }),
      }),
    );
    expect(screen.getByRole("heading", { name: "Choose a new password" })).toBeTruthy();
  });

  it("renders the expired reset link state for an invalid token error", async () => {
    render(
      await ResetPasswordPage({
        searchParams: Promise.resolve({ error: "INVALID_TOKEN" }),
      }),
    );
    expect(screen.getByRole("heading", { name: "This reset link can't be used" })).toBeTruthy();
  });

  it("renders the reset password token page", async () => {
    const element = await ResetPasswordTokenPage({
      params: Promise.resolve({ token: "abc" }),
    });
    render(element);
    expect(screen.getByRole("heading", { name: "Choose a new password" })).toBeTruthy();
  });

  it("renders the verify email page from query params", async () => {
    const verified = await VerifyEmailPage({
      searchParams: Promise.resolve({ verified: "1" }),
    });
    render(verified);
    expect(screen.getByRole("heading", { name: "Email verified" })).toBeTruthy();

    cleanup();
    const errored = await VerifyEmailPage({
      searchParams: Promise.resolve({
        error: "TOKEN_EXPIRED",
        email: "ada@example.com",
      }),
    });
    render(errored);
    expect(screen.getByRole("heading", { name: "Verify your email" })).toBeTruthy();
    expect(screen.getByText(/verification link has expired/)).toBeTruthy();
  });
});
