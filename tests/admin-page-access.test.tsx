// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getAdminProfile: vi.fn(),
  getAdminOverview: vi.fn(),
  listAdminRuns: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));

vi.mock("@/lib/admin/service", () => ({
  getAdminProfile: mocks.getAdminProfile,
}));

vi.mock("@/lib/admin/users", () => ({
  getAdminOverview: mocks.getAdminOverview,
  getAdminUserDetail: vi.fn(),
  listAdminUsers: vi.fn(),
}));

vi.mock("@/lib/admin/payins", () => ({
  listAdminRuns: mocks.listAdminRuns,
  getAdminRunDetail: vi.fn(),
  getAdminPayInPreview: vi.fn(),
}));

import AdminHomePage from "@/app/admin/page";
import AdminSettingsPage from "@/app/admin/settings/page";

const adminSession = {
  user: {
    id: "admin-1",
    firstName: "Ada",
    email: "admin@paysplit.test",
    role: "admin",
  },
};

const customerSession = {
  user: {
    id: "customer-1",
    firstName: "Ada",
    email: "user@paysplit.test",
    role: "customer",
  },
};

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.getAdminProfile.mockReset();
  mocks.getAdminOverview.mockReset();
  mocks.listAdminRuns.mockReset();
  mocks.redirect.mockClear();
});

afterEach(() => {
  cleanup();
});

describe("admin page access", () => {
  it("redirects signed-out visitors to the admin sign in", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(AdminHomePage()).rejects.toThrow("NEXT_REDIRECT:/admin/sign-in");
    await expect(AdminSettingsPage()).rejects.toThrow(
      "NEXT_REDIRECT:/admin/sign-in",
    );
  });

  it("redirects customer sessions away from admin pages", async () => {
    mocks.getSession.mockResolvedValue(customerSession);

    await expect(AdminHomePage()).rejects.toThrow("NEXT_REDIRECT:/admin/sign-in");
    await expect(AdminSettingsPage()).rejects.toThrow(
      "NEXT_REDIRECT:/admin/sign-in",
    );
  });

  it("renders the admin console for an admin session", async () => {
    mocks.getSession.mockResolvedValue(adminSession);
    mocks.getAdminOverview.mockResolvedValue({
      totals: {
        registeredUsers: 12,
        verifiedUsers: 7,
        unverifiedUsers: 5,
        confirmedSalaryCount: 3,
        confirmedSalaryTotalMinor: 45000000,
      },
      currency: "NGN",
    });
    mocks.listAdminRuns.mockResolvedValue({
      runs: [],
      pagination: { limit: 5, offset: 0, total: 0, hasMore: false },
    });

    render(await AdminHomePage());

    expect(
      screen.getByRole("heading", { name: "Welcome back, Ada" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "View users" })
        .getAttribute("href"),
    ).toBe("/admin/users");
    expect(
      screen
        .getAllByRole("link", { name: "Start a test pay-in" })[0]
        .getAttribute("href"),
    ).toBe("/admin/payin");
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("7")).toBeTruthy();
    expect(screen.getByText("5")).toBeTruthy();
  });

  it("renders admin settings with the signed-in profile", async () => {
    mocks.getSession.mockResolvedValue(adminSession);
    mocks.getAdminProfile.mockResolvedValue({
      userId: "admin-1",
      firstName: "Ada",
      lastName: "Admin",
      email: "admin@paysplit.test",
      phone: "+2348012345678",
      role: "admin",
      emailVerified: true,
    });

    render(await AdminSettingsPage());

    expect(
      screen.getByRole("heading", { name: "Admin settings" }),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("Email") as HTMLInputElement).value,
    ).toBe("admin@paysplit.test");
    expect(
      screen.getByRole("heading", { name: "Change password" }),
    ).toBeTruthy();
  });
});
