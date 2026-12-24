// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getProfile: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));

vi.mock("@/lib/profile/service", () => ({
  getProfile: mocks.getProfile,
}));

import ProfileSetupPage, {
  ProfileSetupContent,
} from "@/app/(onboarding)/onboarding/profile/page";
import ProfileSetupError from "@/app/(onboarding)/onboarding/profile/error";
import { OnboardingShell } from "@/components/onboarding/onboarding-shell";

function profile(overrides: Record<string, unknown> = {}) {
  return {
    countryCode: null,
    countryName: null,
    phone: null,
    phoneE164: null,
    expectedSalaryDay: null,
    nextExpectedSalaryDate: null,
    kycStatus: "not_started",
    notifySalaryReceived: true,
    notifySplitSummary: true,
    notifyReceipts: true,
    complete: false,
    ...overrides,
  };
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.getProfile.mockReset();
  mocks.redirect.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("profile setup page", () => {
  it("shows the loading boundary while profile data streams in", () => {
    mocks.getSession.mockReturnValue(new Promise(() => {}));
    render(<ProfileSetupPage />);
    expect(screen.getByText("Loading your profile…")).toBeTruthy();
  });

  it("redirects signed-out visitors to sign in and back to onboarding", async () => {
    mocks.getSession.mockResolvedValue(null);
    await expect(ProfileSetupContent()).rejects.toThrow(
      "NEXT_REDIRECT:/sign-in?next=/onboarding/profile",
    );
    expect(mocks.redirect).toHaveBeenCalledWith(
      "/sign-in?next=/onboarding/profile",
    );
    expect(mocks.getProfile).not.toHaveBeenCalled();
  });

  it("renders the empty setup form for an incomplete profile", async () => {
    mocks.getSession.mockResolvedValue({
      user: { id: "u1", firstName: "Ada", name: "Ada Lovelace" },
    });
    mocks.getProfile.mockResolvedValue(profile());

    render(await ProfileSetupContent());

    expect(
      screen.getByRole("heading", { name: "Set up your profile" }),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("Country") as HTMLSelectElement).value,
    ).toBe("");
    expect(
      (screen.getByLabelText("Phone number") as HTMLInputElement).value,
    ).toBe("");
  });

  it("prefills saved details for a complete profile", async () => {
    mocks.getSession.mockResolvedValue({
      user: { id: "u1", firstName: "Ada", name: "Ada Lovelace" },
    });
    mocks.getProfile.mockResolvedValue(
      profile({
        countryCode: "NG",
        countryName: "Nigeria",
        phone: "0801 234 5678",
        phoneE164: "+2348012345678",
        complete: true,
      }),
    );

    render(await ProfileSetupContent());

    expect(
      screen.getByRole("heading", { name: "Profile details" }),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("Country") as HTMLSelectElement).value,
    ).toBe("NG");
    expect(
      (screen.getByLabelText("Phone number") as HTMLInputElement).value,
    ).toBe("0801 234 5678");
  });

  it("renders the onboarding shell with brand, back link, skip link and main landmark", () => {
    render(
      <OnboardingShell>
        <div>Onboarding content</div>
      </OnboardingShell>,
    );

    expect(
      screen.getByRole("link", { name: "PaySplit home" }).getAttribute("href"),
    ).toBe("/dashboard");
    expect(
      screen.getByRole("link", { name: "Back to dashboard" }).getAttribute("href"),
    ).toBe("/dashboard");
    expect(
      screen
        .getByRole("link", { name: "Skip to main content" })
        .getAttribute("href"),
    ).toBe("#main-content");
    expect(screen.getByRole("main").getAttribute("id")).toBe("main-content");
    expect(screen.getByText("Onboarding content")).toBeTruthy();
  });

  it("renders an error state that can retry or return to the dashboard", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const reset = vi.fn();
    const user = userEvent.setup();
    render(<ProfileSetupError error={new Error("boom")} reset={reset} />);

    expect(
      screen.getByRole("heading", { name: "Profile unavailable" }),
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "We couldn't load your profile.",
    );
    expect(
      screen
        .getByRole("link", { name: "Back to dashboard" })
        .getAttribute("href"),
    ).toBe("/dashboard");

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

