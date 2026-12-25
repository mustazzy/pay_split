// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import Home from "@/app/page";

afterEach(() => {
  cleanup();
});

describe("landing page", () => {
  it("leads with the salary splitting promise and both account actions", () => {
    render(<Home />);

    expect(
      screen.getByRole("heading", {
        name: "Your salary, split automatically.",
        level: 1,
      }),
    ).toBeTruthy();

    const actions = screen.getAllByRole("link", { name: "Create account" });
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) {
      expect(action.getAttribute("href")).toBe("/register");
    }

    const signIns = screen.getAllByRole("link", { name: "Sign in" });
    for (const signIn of signIns) {
      expect(signIn.getAttribute("href")).toBe("/sign-in");
    }
  });

  it("shows the example payday split with its allocations and remainder", () => {
    render(<Home />);

    const preview = screen.getByRole("figure");
    expect(within(preview).getByText("Example payday")).toBeTruthy();
    expect(within(preview).getByText("Rent wallet")).toBeTruthy();
    expect(within(preview).getByText("School fees")).toBeTruthy();
    expect(within(preview).getByText("Family support")).toBeTruthy();
    expect(within(preview).getByText("Left in salary account")).toBeTruthy();
  });

  it("explains how payday runs and answers common questions", () => {
    render(<Home />);

    expect(
      screen.getByRole("heading", { name: "How payday runs", level: 2 }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", {
        name: "Rules run in the order you set them.",
        level: 2,
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", {
        name: "Questions to ask before payday",
        level: 2,
      }),
    ).toBeTruthy();

    const faq = document.getElementById("faq");
    expect(faq).toBeTruthy();
    expect(
      within(faq!).getByText("What if my salary cannot cover every rule?"),
    ).toBeTruthy();
    expect(
      within(faq!).getByText(/Each rule is either paid in full or skipped/),
    ).toBeTruthy();
  });

  it("links every in-page anchor to a section that exists", () => {
    render(<Home />);

    const anchors = Array.from(
      document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]'),
    );
    expect(anchors.length).toBeGreaterThan(0);
    for (const anchor of anchors) {
      const id = anchor.getAttribute("href")!.slice(1);
      expect(document.getElementById(id)).toBeTruthy();
    }
  });
});