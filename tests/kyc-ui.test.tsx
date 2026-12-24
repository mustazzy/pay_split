// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { KycFlow, type KycProfileContext } from "@/components/kyc/kyc-flow";
import { RestrictedActionNotice } from "@/components/kyc/restricted-action-notice";
import { getKycFlowConfig } from "@/lib/kyc/config";
import type {
  KycOverview,
  KycVerificationView,
} from "@/lib/kyc/view-types";

const routerRefresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: routerRefresh }),
}));

function resetRouterRefreshMock() {
  routerRefresh.mockReset();
}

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

const profile: KycProfileContext = {
  complete: true,
  countryCode: "NG",
  countryName: "Nigeria",
  maskedPhone: "+234 80••••••78",
  emailVerified: true,
};

function nigeriaFlow(overrides: Record<string, unknown> = {}) {
  const flow = getKycFlowConfig("NG");
  if (!flow) throw new Error("Expected Nigeria KYC flow");
  return { ...flow, ...overrides };
}

function overview(overrides: Partial<KycOverview> = {}): KycOverview {
  return {
    status: "not_started",
    statusLabel: "Not started",
    livenessStatus: "not_started",
    livenessLabel: "Not started",
    idType: null,
    maskedIdentifier: null,
    actionMessage: null,
    nextStep: "Start identity verification to unlock your salary account.",
    canStart: true,
    flow: nigeriaFlow(),
    verification: null,
    ...overrides,
  };
}

function verification(
  overrides: Partial<KycVerificationView> = {},
): KycVerificationView {
  const now = new Date().toISOString();
  return {
    id: "v1",
    idType: "bvn",
    maskedIdentifier: "BVN •••• 2222",
    status: "in_progress",
    statusLabel: "In progress",
    livenessStatus: "not_started",
    livenessLabel: "Not started",
    stage: "awaiting_code",
    attemptNo: 1,
    canResume: true,
    requiresCode: true,
    requiresLiveness: true,
    codeVerified: false,
    actionMessage: null,
    nextStep: "Enter the verification code we sent to your phone.",
    createdAt: now,
    submittedAt: now,
    approvedAt: null,
    ...overrides,
  };
}

function selfieFile(name = "selfie.png") {
  return new File(["paysplit-selfie-ok"], name, { type: "image/png" });
}

afterEach(() => {
  cleanup();
  resetRouterRefreshMock();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("KYC flow screen", () => {
  it("runs BVN start, code entry and liveness through to approval without echoing the raw identifier", async () => {
    const fetch = mockFetch()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            data: {
              verification: verification(),
              challenge: {
                codeSent: true,
                maskedDestination: "+234 80••••••78",
                expiresAt: new Date(Date.now() + 600_000).toISOString(),
              },
              resumed: false,
              created: true,
            },
          },
          201,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            verification: verification({
              stage: "awaiting_liveness",
              codeVerified: true,
              nextStep:
                "Complete a quick liveness check to finish verifying your identity.",
            }),
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            verification: verification({
              status: "approved",
              statusLabel: "Approved",
              livenessStatus: "passed",
              livenessLabel: "Passed",
              stage: "complete",
              codeVerified: true,
              actionMessage: null,
              nextStep: null,
              approvedAt: new Date().toISOString(),
            }),
          },
        }),
      );
    const user = userEvent.setup();
    render(<KycFlow initialKyc={overview()} profile={profile} />);

    expect(
      screen.getByRole("heading", { name: "Verify your identity" }),
    ).toBeTruthy();
    const bvnRadio = screen.getByRole("radio", {
      name: /BVN Bank Verification Number/,
    }) as HTMLInputElement;
    const ninRadio = screen.getByRole("radio", {
      name: /NIN National Identity Number/,
    }) as HTMLInputElement;
    expect(bvnRadio.checked).toBe(true);
    expect(ninRadio.checked).toBe(false);

    await user.click(screen.getByRole("button", { name: "Verify identity" }));
    expect(
      screen.getByText("Enter a valid 11-digit BVN."),
    ).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();

    const bvnInput = screen.getByLabelText("BVN") as HTMLInputElement;
    await user.type(bvnInput, "2222 222 2222");
    expect(bvnInput.value).toBe("22222222222");
    await user.click(screen.getByRole("button", { name: "Verify identity" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Enter your verification code" }),
      ).toBeTruthy();
    });
    expect(fetch.mock.calls[0][0]).toBe("/api/v1/kyc/start");
    expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toEqual({
      idType: "bvn",
      identifier: "22222222222",
    });
    expect(document.body.textContent ?? "").not.toContain("22222222222");
    expect(screen.getAllByText("BVN •••• 2222").length).toBeGreaterThan(0);
    expect(screen.getAllByText("We sent a verification code to +234 80••••••78.").length).toBeGreaterThan(0);

    const codeInput = screen.getByLabelText(
      "Verification code",
    ) as HTMLInputElement;
    await user.type(codeInput, "1234");
    await user.click(screen.getByRole("button", { name: "Verify code" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Complete your liveness check" }),
      ).toBeTruthy();
    });
    expect(fetch.mock.calls[1][0]).toBe("/api/v1/kyc/v1/code");
    expect(JSON.parse(fetch.mock.calls[1][1].body as string)).toEqual({
      code: "1234",
    });

    const submitLiveness = screen.getByRole("button", {
      name: "Complete liveness check",
    }) as HTMLButtonElement;
    expect(submitLiveness.disabled).toBe(true);

    const selfieInput = screen.getByLabelText("Selfie photo");
    await user.upload(selfieInput, selfieFile());
    await waitFor(() => {
      expect(screen.getByAltText("Selfie preview")).toBeTruthy();
    });
    expect(submitLiveness.disabled).toBe(false);
    await user.click(submitLiveness);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Your identity is verified" }),
      ).toBeTruthy();
    });
    expect(fetch.mock.calls[2][0]).toBe("/api/v1/kyc/v1/liveness");
    expect(routerRefresh).toHaveBeenCalled();
    const livenessBody = JSON.parse(fetch.mock.calls[2][1].body as string);
    expect(livenessBody.image).toMatch(/^data:image\/png;base64,/);
    expect(screen.getByText("Identity verified")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Go to dashboard/ }).getAttribute("href"),
    ).toBe("/dashboard");
    expect(document.body.textContent ?? "").not.toContain("22222222222");
  });

  it("skips the code step when the provider does not require one", async () => {
    const fetch = mockFetch().mockResolvedValueOnce(
      jsonResponse(
        {
          data: {
            verification: verification({
              requiresCode: false,
              codeVerified: true,
              stage: "awaiting_liveness",
              nextStep:
                "Complete a quick liveness check to finish verifying your identity.",
            }),
            challenge: null,
            resumed: false,
            created: true,
          },
        },
        201,
      ),
    );
    const user = userEvent.setup();
    render(
      <KycFlow
        initialKyc={overview({
          flow: nigeriaFlow({
            requiresCode: false,
            instructions:
              "Choose BVN or NIN, enter the 11-digit number, then complete a quick liveness check.",
          }),
        })}
        profile={profile}
      />,
    );

    const progress = screen.getByRole("list", {
      name: "Verification progress",
    });
    expect(within(progress).getAllByRole("listitem")).toHaveLength(3);
    expect(progress.textContent).not.toContain("Code");

    await user.type(screen.getByLabelText("BVN"), "22222222222");
    await user.click(screen.getByRole("button", { name: "Verify identity" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Complete your liveness check" }),
      ).toBeTruthy();
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Verification code")).toBeNull();
  });

  it("lets a user retry liveness after an action_required result", async () => {
    const actionMessage =
      "We couldn't confirm your liveness check. Make sure your face is well lit and try again.";
    const fetch = mockFetch()
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            verification: verification({
              status: "action_required",
              statusLabel: "Action required",
              livenessStatus: "failed",
              livenessLabel: "Failed",
              stage: "awaiting_liveness",
              codeVerified: true,
              actionMessage,
              nextStep:
                "Follow the next step to finish verifying your identity.",
            }),
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            verification: verification({
              status: "approved",
              statusLabel: "Approved",
              livenessStatus: "passed",
              livenessLabel: "Passed",
              stage: "complete",
              codeVerified: true,
              actionMessage: null,
              nextStep: null,
              approvedAt: new Date().toISOString(),
            }),
          },
        }),
      );
    const user = userEvent.setup();
    render(
      <KycFlow
        initialKyc={overview({
          status: "action_required",
          statusLabel: "Action required",
          livenessStatus: "failed",
          livenessLabel: "Failed",
          actionMessage,
          nextStep: "Follow the next step to finish verifying your identity.",
          verification: verification({
            status: "action_required",
            statusLabel: "Action required",
            livenessStatus: "failed",
            livenessLabel: "Failed",
            stage: "awaiting_liveness",
            codeVerified: true,
            actionMessage,
            nextStep: "Follow the next step to finish verifying your identity.",
          }),
        })}
        profile={profile}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Retake your liveness check" }),
    ).toBeTruthy();
    expect(screen.getAllByText(actionMessage).length).toBeGreaterThan(0);

    await user.upload(screen.getByLabelText("Selfie photo"), selfieFile("first.png"));
    await waitFor(() => {
      expect(screen.getByAltText("Selfie preview")).toBeTruthy();
    });
    await user.click(
      screen.getByRole("button", { name: "Complete liveness check" }),
    );

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledTimes(1);
    });
    expect(fetch.mock.calls[0][0]).toBe("/api/v1/kyc/v1/liveness");
    // The failed attempt clears the preview and keeps the retry form open.
    expect(screen.queryByAltText("Selfie preview")).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Retake your liveness check" }),
    ).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Complete liveness check",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    await user.upload(screen.getByLabelText("Selfie photo"), selfieFile("second.png"));
    await waitFor(() => {
      expect(
        (
          screen.getByRole("button", {
            name: "Complete liveness check",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false);
    });
    await user.click(
      screen.getByRole("button", { name: "Complete liveness check" }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Your identity is verified" }),
      ).toBeTruthy();
    });
  });

  it("refreshes a pending review and moves to approved when the provider updates", async () => {
    const actionMessage =
      "Your details are with our verification team for review. We'll update you when the review is complete.";
    const fetch = mockFetch().mockResolvedValueOnce(
      jsonResponse({
        data: {
          verification: verification({
            status: "approved",
            statusLabel: "Approved",
            livenessStatus: "passed",
            livenessLabel: "Passed",
            stage: "complete",
            codeVerified: true,
            actionMessage: null,
            nextStep: null,
            approvedAt: new Date().toISOString(),
          }),
        },
      }),
    );
    const user = userEvent.setup();
    render(
      <KycFlow
        initialKyc={overview({
          status: "pending_review",
          statusLabel: "Pending review",
          livenessStatus: "pending",
          livenessLabel: "Pending",
          actionMessage,
          nextStep: "We'll let you know when the review is complete.",
          verification: verification({
            status: "pending_review",
            statusLabel: "Pending review",
            livenessStatus: "pending",
            livenessLabel: "Pending",
            stage: "pending_review",
            codeVerified: true,
            actionMessage,
            nextStep: "We'll let you know when the review is complete.",
          }),
        })}
        profile={profile}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Identity check in review" }),
    ).toBeTruthy();
    expect(screen.getAllByText("Pending review").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /Check status/ }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Your identity is verified" }),
      ).toBeTruthy();
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe("/api/v1/kyc/v1?refresh=1");
    expect(screen.getByText("Your identity is approved.")).toBeTruthy();
  });

  it("starts a fresh NIN verification after a rejected attempt", async () => {
    const fetch = mockFetch().mockResolvedValueOnce(
      jsonResponse(
        {
          data: {
            verification: verification({
              id: "v2",
              idType: "nin",
              maskedIdentifier: "NIN •••• 6789",
              attemptNo: 2,
            }),
            challenge: {
              codeSent: true,
              maskedDestination: "+234 80••••••78",
              expiresAt: new Date(Date.now() + 600_000).toISOString(),
            },
            resumed: false,
            created: true,
          },
        },
        201,
      ),
    );
    const user = userEvent.setup();
    render(
      <KycFlow
        initialKyc={overview({
          status: "rejected",
          statusLabel: "Rejected",
          livenessStatus: "failed",
          livenessLabel: "Failed",
          actionMessage:
            "The selfie didn't match the photo on your ID. Try again in good lighting or use a different ID.",
          nextStep: "Start a new verification when you're ready to try again.",
          verification: verification({
            status: "rejected",
            statusLabel: "Rejected",
            livenessStatus: "failed",
            livenessLabel: "Failed",
            stage: "rejected",
            codeVerified: true,
            actionMessage:
              "The selfie didn't match the photo on your ID. Try again in good lighting or use a different ID.",
            nextStep:
              "Start a new verification when you're ready to try again.",
          }),
        })}
        profile={profile}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Verify your identity again" }),
    ).toBeTruthy();
    expect(screen.getAllByText("Verification not approved").length).toBeGreaterThan(0);

    await user.click(
      screen.getByRole("radio", { name: /NIN National Identity Number/ }),
    );
    await user.type(screen.getByLabelText("NIN"), "70123456789");
    await user.click(screen.getByRole("button", { name: "Verify identity" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Enter your verification code" }),
      ).toBeTruthy();
    });
    expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toEqual({
      idType: "nin",
      identifier: "70123456789",
    });
    expect(screen.getAllByText("NIN •••• 6789").length).toBeGreaterThan(0);
  });

  it("collects international document details and shows manual review", async () => {
    const flow = getKycFlowConfig("GH");
    if (!flow) throw new Error("Expected Ghana KYC flow");
    const fetch = mockFetch().mockResolvedValueOnce(
      jsonResponse(
        {
          data: {
            verification: verification({
              idType: "international",
              maskedIdentifier: "ID •••• 5678",
              status: "pending_review",
              statusLabel: "Pending review",
              livenessStatus: "pending",
              livenessLabel: "Pending",
              stage: "pending_review",
              requiresCode: false,
              requiresLiveness: false,
              codeVerified: true,
              actionMessage:
                "Your details are with our verification team for review. We'll update you when the review is complete.",
              nextStep: "We'll let you know when the review is complete.",
            }),
            challenge: null,
            resumed: false,
            created: true,
          },
        },
        201,
      ),
    );
    const user = userEvent.setup();
    render(
      <KycFlow
        initialKyc={overview({
          flow,
          nextStep: "Start identity verification to unlock your salary account.",
        })}
        profile={{
          complete: true,
          countryCode: "GH",
          countryName: "Ghana",
          maskedPhone: "+233 24••••••67",
          emailVerified: true,
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Verify identity" }));
    expect(screen.getByText("Document number is required.")).toBeTruthy();
    expect(screen.getByText("Date of birth is required.")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText("Identity document"), "passport");
    await user.type(screen.getByLabelText("Document number"), "p12345678");
    await user.type(screen.getByLabelText("Date of birth"), "1990-01-01");
    await user.type(screen.getByLabelText("Residential address"), "1 Test Street");
    await user.click(screen.getByRole("button", { name: "Verify identity" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Identity check in review" }),
      ).toBeTruthy();
    });
    expect(fetch.mock.calls[0][0]).toBe("/api/v1/kyc/start");
    expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toEqual({
      idType: "international",
      documentType: "passport",
      documentNumber: "P12345678",
      dateOfBirth: "1990-01-01",
      address: "1 Test Street",
    });
    expect(screen.getAllByText("ID •••• 5678").length).toBeGreaterThan(0);
  });

  it("shows Dojah sandbox test identifiers and can fill the selected ID type", async () => {
    const user = userEvent.setup();
    render(
      <KycFlow
        initialKyc={overview()}
        profile={profile}
        sandboxIdentifiers={{ bvn: "22222222222", nin: "70123456789" }}
      />,
    );

    expect(screen.getByText("22222222222")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Use test BVN" }));
    expect((screen.getByLabelText("BVN") as HTMLInputElement).value).toBe(
      "22222222222",
    );

    await user.click(
      screen.getByRole("radio", { name: /NIN National Identity Number/ }),
    );
    expect(screen.getByText("70123456789")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Use test NIN" }));
    expect((screen.getByLabelText("NIN") as HTMLInputElement).value).toBe(
      "70123456789",
    );
  });

  it("shows server field errors and network failures without losing the form", async () => {
    const fetch = mockFetch()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "IDENTITY_CHECK_FAILED",
              message:
                "We couldn't verify those details. Check them and try again.",
              fields: {
                identifier: "Check the BVN and try again.",
              },
            },
          },
          422,
        ),
      )
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const user = userEvent.setup();
    render(<KycFlow initialKyc={overview()} profile={profile} />);

    await user.type(screen.getByLabelText("BVN"), "11111111111");
    await user.click(screen.getByRole("button", { name: "Verify identity" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "We couldn't verify those details.",
      );
    });
    expect(screen.getByText("Check the BVN and try again.")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Verify your identity" }),
    ).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Verify identity" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "We couldn't reach PaySplit",
      );
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("gates verification behind email and profile setup", () => {
    const { rerender } = render(
      <KycFlow
        initialKyc={overview()}
        profile={{ ...profile, emailVerified: false }}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Verify your email first" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Verify email/ }).getAttribute("href"),
    ).toBe("/verify-email");

    rerender(
      <KycFlow
        initialKyc={overview()}
        profile={{ ...profile, complete: false, maskedPhone: null }}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Set up your profile first" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Set up profile/ }).getAttribute("href"),
    ).toBe("/onboarding/profile");
  });
});

describe("restricted action notice", () => {
  it("explains why a financial action is locked and the next step", () => {
    render(
      <RestrictedActionNotice
        status="pending_review"
        actionMessage="Your details are with our verification team for review."
        nextStep="We'll let you know when the review is complete."
        actionName="split rules"
      />,
    );

    expect(
      screen.getByRole("heading", {
        name: "Verify your identity to use split rules",
      }),
    ).toBeTruthy();
    expect(screen.getByText("Locked until verified")).toBeTruthy();
    expect(
      screen.getByText(
        /Identity status: Pending review\. Your details are with our verification team/,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Next step: We'll let you know when the review is complete.",
      ),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: /View verification status/ })
        .getAttribute("href"),
    ).toBe("/onboarding/identity");
  });

  it("uses status-specific copy for every non-approved status and renders nothing when approved", () => {
    const { container, rerender } = render(
      <RestrictedActionNotice status="rejected" />,
    );
    expect(
      screen.getByRole("heading", {
        name: "Verify your identity to use financial features",
      }),
    ).toBeTruthy();
    expect(screen.getByText(/Identity status: Rejected\./)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Try verification again/ }),
    ).toBeTruthy();

    rerender(<RestrictedActionNotice status="approved" />);
    expect(container.textContent).toBe("");
  });
});
