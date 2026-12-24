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
import { AppShell } from "@/components/app-shell/app-shell";
import { APP_NAV_ITEMS } from "@/components/app-shell/nav-items";

const router = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

const expectedNavigation = [
  { label: "Dashboard", href: "/dashboard" },
  { label: "Wallets", href: "/wallets" },
  { label: "Beneficiaries", href: "/beneficiaries" },
  { label: "Split", href: "/split" },
  { label: "Transactions", href: "/transactions" },
  { label: "Settings", href: "/settings" },
];

beforeEach(() => {
  router.push.mockReset();
  router.refresh.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.style.overflow = "";
});

describe("app shell", () => {
  it("renders the primary navigation, active section, brand link, and main landmark", () => {
    render(
      <AppShell activeHref="/split/history" user={{ firstName: "Ada" }}>
        <div>Section content</div>
      </AppShell>,
    );

    expect(APP_NAV_ITEMS.map(({ label, href }) => ({ label, href }))).toEqual(
      expectedNavigation,
    );

    const primary = screen.getByRole("navigation", { name: "Primary" });
    const links = within(primary).getAllByRole("link");

    expect(links.map((link) => link.textContent)).toEqual(
      expectedNavigation.map((item) => item.label),
    );
    expect(links.map((link) => link.getAttribute("href"))).toEqual(
      expectedNavigation.map((item) => item.href),
    );

    const active = within(primary).getByRole("link", { name: "Split" });
    expect(active.getAttribute("aria-current")).toBe("page");
    expect(active.className).toContain("after:bg-primary");
    expect(
      links.filter((link) => link.getAttribute("aria-current") === "page"),
    ).toHaveLength(1);

    expect(
      screen.getByRole("link", { name: "PaySplit home" }).getAttribute("href"),
    ).toBe("/dashboard");
    expect(
      screen
        .getByRole("link", { name: "Skip to main content" })
        .getAttribute("href"),
    ).toBe("#main-content");

    const main = screen.getByRole("main");
    expect(main.getAttribute("id")).toBe("main-content");
    expect(main.textContent).toContain("Section content");
  });

  it("opens the mobile navigation drawer, closes it with Escape, and restores focus", async () => {
    const user = userEvent.setup();
    render(
      <AppShell activeHref="/wallets" user={{ firstName: "Ada" }}>
        <div>Wallet content</div>
      </AppShell>,
    );

    const trigger = screen.getByRole("button", {
      name: "Open navigation menu",
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("dialog", { name: "Main navigation" })).toBeNull();

    await user.click(trigger);

    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(document.body.style.overflow).toBe("hidden");

    const dialog = screen.getByRole("dialog", { name: "Main navigation" });
    const mobileNav = within(dialog).getByRole("navigation", {
      name: "Mobile primary",
    });
    expect(
      within(mobileNav)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(expectedNavigation.map((item) => item.label));

    const active = within(mobileNav).getByRole("link", { name: "Wallets" });
    expect(active.getAttribute("aria-current")).toBe("page");
    expect(active.className).toContain("bg-secondary");
    expect(within(dialog).getByText("Signed in as")).toBeTruthy();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "Main navigation" })).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(trigger);
  });

  it("closes the mobile navigation drawer from its close button", async () => {
    const user = userEvent.setup();
    render(
      <AppShell activeHref="/dashboard" user={{ firstName: "Ada" }}>
        <div>Dashboard content</div>
      </AppShell>,
    );

    await user.click(
      screen.getByRole("button", { name: "Open navigation menu" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Main navigation" });

    await user.click(
      within(dialog).getByRole("button", { name: "Close navigation menu" }),
    );

    expect(screen.queryByRole("dialog", { name: "Main navigation" })).toBeNull();
  });

  it("opens the account menu and signs out through the API", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("{}", { status: 200 }));

    render(
      <AppShell activeHref="/dashboard" user={{ firstName: "Ada" }}>
        <div>Dashboard content</div>
      </AppShell>,
    );

    const trigger = screen.getByRole("button", {
      name: "Account menu for Ada",
    });
    expect(screen.queryByRole("menu", { name: "Account" })).toBeNull();

    await user.click(trigger);

    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const menu = screen.getByRole("menu", { name: "Account" });
    expect(
      within(menu).getByRole("menuitem", { name: "Settings" }).getAttribute("href"),
    ).toBe("/settings");

    await user.click(within(menu).getByRole("menuitem", { name: "Sign out" }));

    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith("/sign-in");
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/sign-out",
      expect.objectContaining({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );
  });

  it("shows a failure message when sign-out fails", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));

    render(
      <AppShell activeHref="/dashboard" user={{ firstName: "Ada" }}>
        <div>Dashboard content</div>
      </AppShell>,
    );

    await user.click(
      screen.getByRole("button", { name: "Account menu for Ada" }),
    );
    const menu = screen.getByRole("menu", { name: "Account" });
    const signOut = within(menu).getByRole("menuitem", { name: "Sign out" });

    await user.click(signOut);

    await waitFor(() => {
      expect(within(menu).getByRole("alert").textContent).toContain(
        "couldn't sign you out",
      );
    });
    expect(router.push).not.toHaveBeenCalled();
    expect(
      within(menu).getByRole("menuitem", { name: "Sign out" }).hasAttribute(
        "disabled",
      ),
    ).toBe(false);
  });

  it("closes the account menu on Escape and on an outside click", async () => {
    const user = userEvent.setup();
    render(
      <AppShell activeHref="/dashboard" user={{ firstName: "Ada" }}>
        <div>Dashboard content</div>
      </AppShell>,
    );

    const trigger = screen.getByRole("button", {
      name: "Account menu for Ada",
    });

    await user.click(trigger);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu", { name: "Account" })).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await user.click(trigger);
    expect(screen.getByRole("menu", { name: "Account" })).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu", { name: "Account" })).toBeNull();
  });
});
