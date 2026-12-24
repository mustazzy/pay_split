import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { GET as onboardingGET } from "@/app/api/v1/onboarding/status/route";
import { PATCH as profilePATCH } from "@/app/api/v1/profile/route";
import * as schema from "@/lib/db/schema";
import { createTestDb } from "./helpers/db";
import {
  apiRequest,
  registerVerifiedUser,
  type VerifiedUser,
} from "./helpers/auth";
import { restoreMailSender } from "./helpers/mail";

const { db, client } = createTestDb();

function getOnboarding(cookie?: string) {
  return onboardingGET(
    apiRequest("/api/v1/onboarding/status", { cookies: cookie }),
  );
}

function patchProfile(
  body: unknown,
  cookie?: string,
): ReturnType<typeof profilePATCH> {
  return profilePATCH(
    apiRequest("/api/v1/profile", {
      method: "PATCH",
      body,
      cookies: cookie,
    }),
  );
}

async function insertKyc(
  userId: string,
  input: {
    idType: "bvn" | "nin" | "international";
    idLast4: string;
    status: (typeof schema.kycStatusEnum.enumValues)[number];
    livenessStatus: (typeof schema.livenessStatusEnum.enumValues)[number];
    encryptedIdentifier: string;
    createdAt?: Date;
  },
) {
  const [row] = await db
    .insert(schema.kycVerifications)
    .values({
      userId,
      provider: "dojah",
      providerReference: `ref-${crypto.randomUUID()}`,
      idType: input.idType,
      idLast4: input.idLast4,
      encryptedIdentifier: input.encryptedIdentifier,
      status: input.status,
      livenessStatus: input.livenessStatus,
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    })
    .returning();
  return row;
}

let user: VerifiedUser;

beforeEach(async () => {
  await db.delete(schema.kycVerifications);
  await db.delete(schema.userProfiles);
  await db.delete(schema.auditLogs);
  await db.delete(schema.rateLimits);
  user = await registerVerifiedUser(db);
});

afterEach(() => {
  restoreMailSender();
});

afterAll(async () => {
  await client.end({ timeout: 5 });
});

describe("onboarding status API", () => {
  it("rejects unauthenticated requests", async () => {
    const res = await getOnboarding();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: {
        code: "UNAUTHORIZED",
        message: "Sign in to continue.",
      },
    });
  });

  it("reports profile setup as the next step for a new verified user", async () => {
    const res = await getOnboarding(user.cookie);
    expect(res.status).toBe(200);
    const body = await res.json();
    const onboarding = body.data.onboarding;

    expect(onboarding).toMatchObject({
      complete: false,
      completedCount: 1,
      totalCount: 3,
      currentStep: "profile",
      prompts: ["profile", "identity"],
      overallStatus: "in_progress",
      overallLabel: "In progress",
      masked: {
        email: `us${"•".repeat(user.email.split("@")[0].length - 2)}@example.test`,
        phone: null,
        identity: null,
      },
    });
    expect(onboarding.steps.map((step: { key: string }) => step.key)).toEqual([
      "email",
      "profile",
      "identity",
    ]);
    expect(onboarding.steps[0]).toMatchObject({
      complete: true,
      state: "completed",
      statusLabel: "Verified",
    });
    expect(onboarding.steps[1]).toMatchObject({
      complete: false,
      state: "action_required",
      promptTitle: "Finish setting up your profile",
      actionLabel: "Set up profile",
      actionHref: "/onboarding/profile",
    });
    expect(onboarding.steps[2]).toMatchObject({
      complete: false,
      state: "locked",
      statusLabel: "Locked",
      actionHref: null,
    });

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(user.email);
    expect(serialized).not.toContain(user.email.split("@")[0]);
    expect(serialized).toContain(`us${"•".repeat(user.email.split("@")[0].length - 2)}@example.test`);
  });

  it("moves the next step to identity after the profile is saved, returning only masked details", async () => {
    const saveRes = await patchProfile(
      { countryCode: "NG", phone: "0801 234 5678" },
      user.cookie,
    );
    expect(saveRes.status).toBe(200);

    const res = await getOnboarding(user.cookie);
    expect(res.status).toBe(200);
    const body = await res.json();
    const onboarding = body.data.onboarding;

    expect(onboarding).toMatchObject({
      complete: false,
      completedCount: 2,
      currentStep: "identity",
      prompts: ["identity"],
      masked: {
        phone: "+234 80••••••78",
        identity: null,
      },
    });
    expect(onboarding.steps[1]).toMatchObject({
      complete: true,
      state: "completed",
      secondaryActionLabel: "Edit profile",
      secondaryActionHref: "/onboarding/profile",
      detail: "Nigeria · +234 80••••••78",
    });
    expect(onboarding.steps[2]).toMatchObject({
      complete: false,
      state: "action_required",
      statusLabel: "Not started",
      promptTitle: "Verify your identity",
      actionLabel: "Verify identity",
      actionHref: "/onboarding/identity",
      detail: null,
    });
    expect(onboarding.steps[2].promptDescription).toContain("Choose BVN or NIN");

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("0801 234 5678");
    expect(serialized).not.toContain("08012345678");
    expect(serialized).not.toContain("+2348012345678");
    expect(serialized).toContain("+234 80••••••78");
  });

  it("uses the latest KYC record, masks the identifier, and completes onboarding once approved", async () => {
    await patchProfile(
      { countryCode: "NG", phone: "08012345678" },
      user.cookie,
    );

    await insertKyc(user.user.id, {
      idType: "bvn",
      idLast4: "8901",
      status: "pending_review",
      livenessStatus: "pending",
      encryptedIdentifier: "enc::super-secret-bvn-12345678901",
      createdAt: new Date(Date.now() - 60_000),
    });
    await db
      .update(schema.userProfiles)
      .set({ kycStatus: "pending_review" })
      .where(eq(schema.userProfiles.userId, user.user.id));

    const pendingRes = await getOnboarding(user.cookie);
    expect(pendingRes.status).toBe(200);
    const pendingBody = await pendingRes.json();
    const pending = pendingBody.data.onboarding;

    expect(pending).toMatchObject({
      complete: false,
      completedCount: 2,
      currentStep: "identity",
      prompts: ["identity"],
      overallStatus: "pending_review",
      overallLabel: "Pending review",
      masked: { identity: "BVN •••• 8901" },
      kyc: {
        status: "pending_review",
        statusLabel: "Pending review",
        livenessStatus: "pending",
        livenessLabel: "Pending",
        idType: "bvn",
        maskedIdentifier: "BVN •••• 8901",
      },
    });
    expect(pending.steps[2]).toMatchObject({
      state: "pending_review",
      statusLabel: "Pending review",
      promptTitle: "Identity check pending review",
      actionLabel: "View verification status",
      actionHref: "/onboarding/identity",
      detail: "BVN •••• 8901",
    });

    const pendingSerialized = JSON.stringify(pendingBody);
    expect(pendingSerialized).not.toContain("enc::super-secret");
    expect(pendingSerialized).not.toContain("12345678901");
    expect(pendingSerialized).toContain("BVN •••• 8901");

    // A newer attempt supersedes the earlier one.
    await insertKyc(user.user.id, {
      idType: "nin",
      idLast4: "4321",
      status: "approved",
      livenessStatus: "passed",
      encryptedIdentifier: "enc::super-secret-nin-99887766554",
      createdAt: new Date(),
    });
    await db
      .update(schema.userProfiles)
      .set({ kycStatus: "approved" })
      .where(eq(schema.userProfiles.userId, user.user.id));

    const approvedRes = await getOnboarding(user.cookie);
    expect(approvedRes.status).toBe(200);
    const approvedBody = await approvedRes.json();
    const approved = approvedBody.data.onboarding;

    expect(approved).toMatchObject({
      complete: true,
      completedCount: 3,
      totalCount: 3,
      currentStep: null,
      prompts: [],
      overallStatus: "approved",
      overallLabel: "Approved",
      masked: { identity: "NIN •••• 4321" },
      kyc: {
        status: "approved",
        statusLabel: "Approved",
        livenessStatus: "passed",
        livenessLabel: "Passed",
        idType: "nin",
        maskedIdentifier: "NIN •••• 4321",
      },
    });
    expect(approved.steps.every((step: { complete: boolean }) => step.complete)).toBe(
      true,
    );
    expect(
      approved.steps.every(
        (step: { promptTitle: string | null; actionHref: string | null }) =>
          step.promptTitle === null && step.actionHref === null,
      ),
    ).toBe(true);

    const approvedSerialized = JSON.stringify(approvedBody);
    expect(approvedSerialized).not.toContain("enc::super-secret");
    expect(approvedSerialized).not.toContain("99887766554");
    expect(approvedSerialized).not.toContain("8901");
    expect(approvedSerialized).toContain("NIN •••• 4321");
  });

  it("keeps one user's onboarding status isolated from another user's", async () => {
    const other = await registerVerifiedUser(db, { firstName: "Grace" });

    await patchProfile(
      { countryCode: "NG", phone: "08012345678" },
      user.cookie,
    );
    await insertKyc(user.user.id, {
      idType: "bvn",
      idLast4: "8901",
      status: "approved",
      livenessStatus: "passed",
      encryptedIdentifier: "enc::secret",
    });
    await db
      .update(schema.userProfiles)
      .set({ kycStatus: "approved" })
      .where(eq(schema.userProfiles.userId, user.user.id));

    const mineRes = await getOnboarding(user.cookie);
    expect((await mineRes.json()).data.onboarding.complete).toBe(true);

    const otherRes = await getOnboarding(other.cookie);
    expect(otherRes.status).toBe(200);
    const otherOnboarding = (await otherRes.json()).data.onboarding;
    expect(otherOnboarding).toMatchObject({
      complete: false,
      completedCount: 1,
      currentStep: "profile",
      prompts: ["profile", "identity"],
    });
    expect(otherOnboarding.masked.identity).toBeNull();
    expect(otherOnboarding.masked.phone).toBeNull();
    expect(JSON.stringify(otherOnboarding)).not.toContain("8901");
  });

  it("reflects action-required and rejected KYC states with clear next actions", async () => {
    await patchProfile(
      { countryCode: "GH", phone: "024 123 4567" },
      user.cookie,
    );

    for (const scenario of [
      {
        kycStatus: "action_required" as const,
        livenessStatus: "action_required" as const,
        prompt: "More information needed",
        action: "Continue verification",
        state: "action_required",
      },
      {
        kycStatus: "rejected" as const,
        livenessStatus: "failed" as const,
        prompt: "Identity verification wasn't approved",
        action: "Review next steps",
        state: "rejected",
      },
      {
        kycStatus: "reverification_required" as const,
        livenessStatus: "passed" as const,
        prompt: "Verify your identity again",
        action: "Start re-verification",
        state: "reverification_required",
      },
    ]) {
      await insertKyc(user.user.id, {
        idType: "international",
        idLast4: "AB12",
        status: scenario.kycStatus,
        livenessStatus: scenario.livenessStatus,
        encryptedIdentifier: "enc::intl-secret",
      });
      await db
        .update(schema.userProfiles)
        .set({ kycStatus: scenario.kycStatus })
        .where(eq(schema.userProfiles.userId, user.user.id));

      const res = await getOnboarding(user.cookie);
      expect(res.status).toBe(200);
      const onboarding = (await res.json()).data.onboarding;
      expect(onboarding.complete).toBe(false);
      expect(onboarding.currentStep).toBe("identity");
      expect(onboarding.overallStatus).toBe(scenario.kycStatus);
      expect(onboarding.masked.phone).toBe("+233 24•••••67");
      expect(onboarding.masked.identity).toBe("ID •••• ••12");
      expect(onboarding.steps[2]).toMatchObject({
        state: scenario.state,
        promptTitle: scenario.prompt,
        actionLabel: scenario.action,
        actionHref: "/onboarding/identity",
      });
      expect(JSON.stringify(onboarding)).not.toContain("intl-secret");
    }
  });
});
