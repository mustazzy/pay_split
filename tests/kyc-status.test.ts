import { describe, expect, it } from "vitest";
import {
  assertKycTransition,
  canTransitionKycStatus,
  KYC_STATUS_LABELS,
  mapProviderStatus,
  mapProviderStatusEvent,
  nextStepForKycStatus,
  reasonMessage,
  sanitizeReason,
  stageForStatus,
  type KycStatus,
} from "@/lib/kyc/status";

describe("mapProviderStatus", () => {
  it("maps provider aliases regardless of case, spacing or hyphens", () => {
    expect(mapProviderStatus("Ongoing")).toBe("in_progress");
    expect(mapProviderStatus("pending")).toBe("pending_review");
    expect(mapProviderStatus("Under Review")).toBe("pending_review");
    expect(mapProviderStatus("Completed")).toBe("approved");
    expect(mapProviderStatus("verified")).toBe("approved");
    expect(mapProviderStatus("Failed")).toBe("rejected");
    expect(mapProviderStatus("Abandoned")).toBe("action_required");
    expect(mapProviderStatus("re-verification required")).toBe(
      "reverification_required",
    );
    expect(mapProviderStatus("not started")).toBe("not_started");
  });

  it("never maps an unknown or empty status to approved", () => {
    expect(mapProviderStatus("something_new")).toBe("in_progress");
    expect(mapProviderStatus("")).toBe("in_progress");
    expect(mapProviderStatus(null)).toBe("in_progress");
  });

  it("maps every canonical status label to its own status", () => {
    const canonical = Object.keys(KYC_STATUS_LABELS) as KycStatus[];
    for (const status of canonical) {
      expect(mapProviderStatus(status), status).toBe(status);
      expect(mapProviderStatus(KYC_STATUS_LABELS[status]), status).toBe(status);
      expect(mapProviderStatus(status.toUpperCase()), status).toBe(status);
    }
  });
});

describe("mapProviderStatusEvent", () => {
  it("approves only when identity is not mismatched and liveness is not failed", () => {
    expect(
      mapProviderStatusEvent({
        status: "Completed",
        livenessPassed: true,
        identityMatched: true,
      }),
    ).toEqual({
      status: "approved",
      livenessStatus: "passed",
      actionReason: null,
      failureReason: null,
    });
  });

  it("turns an approved event with failed liveness into action_required", () => {
    const mapped = mapProviderStatusEvent({
      status: "approved",
      livenessPassed: false,
      reason: "liveness_check_failed",
    });
    expect(mapped).toEqual({
      status: "action_required",
      livenessStatus: "failed",
      actionReason: "liveness_check_failed",
      failureReason: null,
    });
  });

  it("turns an approved event with identity mismatch into rejected", () => {
    const mapped = mapProviderStatusEvent({
      status: "approved",
      livenessPassed: true,
      identityMatched: false,
      reason: "face_mismatch",
    });
    expect(mapped).toEqual({
      status: "rejected",
      livenessStatus: "passed",
      actionReason: null,
      failureReason: "face_mismatch",
    });
  });

  it("maps pending review, rejection, action required and reverification", () => {
    expect(
      mapProviderStatusEvent({ status: "Pending", livenessPassed: true }),
    ).toMatchObject({
      status: "pending_review",
      livenessStatus: "passed",
      actionReason: null,
      failureReason: null,
    });
    expect(
      mapProviderStatusEvent({ status: "Failed", livenessPassed: false }),
    ).toEqual({
      status: "rejected",
      livenessStatus: "failed",
      actionReason: null,
      failureReason: "verification_failed",
    });
    expect(
      mapProviderStatusEvent({
        status: "Abandoned",
        reason: "user_left",
      }),
    ).toEqual({
      status: "action_required",
      livenessStatus: "action_required",
      actionReason: "user_left",
      failureReason: null,
    });
    expect(
      mapProviderStatusEvent({ status: "recheck_required" }),
    ).toEqual({
      status: "reverification_required",
      livenessStatus: "not_started",
      actionReason: "reverification_required",
      failureReason: null,
    });
    expect(
      mapProviderStatusEvent({ status: "Ongoing" }),
    ).toEqual({
      status: "in_progress",
      livenessStatus: "not_started",
      actionReason: null,
      failureReason: null,
    });
  });

  it("sanitises provider reason strings", () => {
    expect(
      mapProviderStatusEvent({
        status: "Failed",
        reason: "  Face Match Failed!!  ",
      }).failureReason,
    ).toBe("face_match_failed");
  });
});

describe("KYC state transitions", () => {
  it("allows the documented transitions and blocks skipping out of approved", () => {
    expect(canTransitionKycStatus("not_started", "in_progress")).toBe(true);
    expect(canTransitionKycStatus("in_progress", "pending_review")).toBe(true);
    expect(canTransitionKycStatus("pending_review", "approved")).toBe(true);
    expect(canTransitionKycStatus("pending_review", "action_required")).toBe(
      true,
    );
    expect(canTransitionKycStatus("action_required", "in_progress")).toBe(true);
    expect(canTransitionKycStatus("rejected", "in_progress")).toBe(true);
    expect(canTransitionKycStatus("approved", "reverification_required")).toBe(
      true,
    );
    expect(canTransitionKycStatus("approved", "in_progress")).toBe(false);
    expect(canTransitionKycStatus("approved", "rejected")).toBe(false);
    expect(canTransitionKycStatus("reverification_required", "in_progress")).toBe(
      true,
    );
    expect(canTransitionKycStatus("in_progress", "in_progress")).toBe(true);
  });

  it("assertKycTransition throws on an invalid transition", () => {
    expect(() =>
      assertKycTransition("approved", "rejected"),
    ).toThrow(/Invalid KYC status transition/);
    expect(() =>
      assertKycTransition("not_started", "in_progress"),
    ).not.toThrow();
  });

  it("enforces the complete transition matrix for every status pair", () => {
    const allowed: Record<KycStatus, readonly KycStatus[]> = {
      not_started: [
        "in_progress",
        "pending_review",
        "action_required",
        "approved",
        "rejected",
      ],
      in_progress: [
        "pending_review",
        "action_required",
        "approved",
        "rejected",
      ],
      pending_review: [
        "approved",
        "action_required",
        "rejected",
        "in_progress",
      ],
      action_required: [
        "in_progress",
        "pending_review",
        "approved",
        "rejected",
      ],
      approved: ["reverification_required"],
      rejected: ["in_progress", "pending_review", "approved"],
      reverification_required: [
        "in_progress",
        "pending_review",
        "approved",
        "rejected",
      ],
    };
    const statuses = Object.keys(KYC_STATUS_LABELS) as KycStatus[];

    for (const from of statuses) {
      for (const to of statuses) {
        const expected = from === to || allowed[from].includes(to);
        expect(
          canTransitionKycStatus(from, to),
          `${from} → ${to} should be ${expected ? "allowed" : "blocked"}`,
        ).toBe(expected);
        if (expected) {
          expect(() => assertKycTransition(from, to)).not.toThrow();
        } else {
          expect(() => assertKycTransition(from, to)).toThrow(
            `Invalid KYC status transition: ${from} → ${to}`,
          );
        }
      }
    }
  });
});

describe("status copy helpers", () => {
  it("sanitises reasons and bounds their length", () => {
    expect(sanitizeReason("  Face-Match Failed!! ")).toBe("face-match_failed");
    expect(sanitizeReason("")).toBe("verification_required");
    expect(sanitizeReason(null)).toBe("verification_required");
    expect(sanitizeReason("a".repeat(100)).length).toBe(64);
  });

  it("maps known reasons to user-facing messages and falls back safely", () => {
    expect(reasonMessage("face_mismatch")).toContain("selfie");
    expect(reasonMessage("liveness_check_failed")).toContain("liveness");
    expect(reasonMessage("unknown_reason", "Fallback")).toBe("Fallback");
    expect(reasonMessage(null, "Fallback")).toBe("Fallback");
  });

  it("computes stages for each status", () => {
    expect(stageForStatus("in_progress", false, true)).toBe("awaiting_code");
    expect(stageForStatus("in_progress", true, true)).toBe(
      "awaiting_liveness",
    );
    expect(stageForStatus("in_progress", true, false)).toBe("pending_review");
    expect(stageForStatus("pending_review", true, true)).toBe("pending_review");
    expect(stageForStatus("action_required", true, true)).toBe(
      "awaiting_liveness",
    );
    expect(stageForStatus("approved", true, true)).toBe("complete");
    expect(stageForStatus("rejected", true, true)).toBe("rejected");
  });

  it("gives the next step for each status", () => {
    expect(nextStepForKycStatus("approved")).toBeNull();
    expect(nextStepForKycStatus("in_progress", "awaiting_code")).toContain(
      "code",
    );
    expect(nextStepForKycStatus("in_progress", "awaiting_liveness")).toContain(
      "liveness",
    );
    expect(nextStepForKycStatus("pending_review")).toContain("review");
    expect(nextStepForKycStatus("not_started")).toContain("Start");
    expect(nextStepForKycStatus("rejected")).toContain("new verification");
    expect(nextStepForKycStatus("reverification_required")).toContain("restore");
  });
});
