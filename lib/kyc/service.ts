import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {
  decryptIdentifier,
  encryptIdentifier,
  lastFour,
} from "@/lib/crypto/encryption";
import {
  getKycFlowConfig,
  getSandboxTestIdentifiers,
  validateKycStartInput,
  type KycFlowConfig,
} from "@/lib/kyc/config";
import { KycError } from "@/lib/kyc/errors";
import { getKycProvider } from "@/lib/kyc/provider";
import { KycProviderError, type KycProvider } from "@/lib/kyc/provider-types";
import {
  KYC_STATUS_LABELS,
  LIVENESS_STATUS_LABELS,
  canTransitionKycStatus,
  mapProviderStatusEvent,
  nextStepForKycStatus,
  reasonMessage,
  sanitizeReason,
  stageForStatus,
  type KycStage,
  type KycStatus,
  type MappedProviderStatus,
} from "@/lib/kyc/status";
import type {
  KycCodeStep,
  KycOverview,
  KycVerificationView,
} from "@/lib/kyc/view-types";
export type { KycCodeStep, KycOverview, KycVerificationView } from "@/lib/kyc/view-types";
import { maskIdentifierLabel, maskPhoneE164 } from "@/lib/onboarding/mask";
import type {
  KycIdType,
  OnboardingStatusView,
} from "@/lib/onboarding/steps";
import { consumeRateLimit } from "@/lib/rate-limit";
import { getProfile } from "@/lib/profile/service";
import { assertResourceOwnership } from "@/lib/auth/authorization";
import {
  notifyKycResult,
  type KycResultNotificationStatus,
} from "@/lib/notifications/service";
import { writeAuditLog } from "@/lib/security/audit";
import { env } from "@/lib/env";

type KycRow = typeof schema.kycVerifications.$inferSelect;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

interface KycFlowState {
  stage?: KycStage;
  otpReference?: string;
  otpSentAt?: string | null;
  otpExpiresAt?: string | null;
  codeVerified?: boolean;
  codeVerifiedAt?: string | null;
  identityVerified?: boolean;
  requiresCode?: boolean;
  requiresLiveness?: boolean;
  manualReview?: boolean;
  documentType?: string;
  livenessAttempts?: number;
  lastLivenessAt?: string | null;
}


function parseFlowState(row: Pick<KycRow, "providerPayload">): KycFlowState {
  const payload = row.providerPayload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {};
  }
  return payload as KycFlowState;
}

function inferRequiresCode(row: Pick<KycRow, "idType">): boolean {
  return row.idType !== "international";
}

function inferRequiresLiveness(row: Pick<KycRow, "idType">): boolean {
  return row.idType !== "international";
}

function toVerificationView(row: KycRow): KycVerificationView {
  const state = parseFlowState(row);
  const requiresCode = state.requiresCode ?? inferRequiresCode(row);
  const requiresLiveness = state.requiresLiveness ?? inferRequiresLiveness(row);
  const codeVerified = Boolean(state.codeVerified);
  const stage =
    state.stage ??
    stageForStatus(row.status, codeVerified, requiresLiveness);

  let actionMessage: string | null = null;
  if (row.status === "action_required") {
    actionMessage = reasonMessage(
      row.actionReason,
      "Follow the next step to finish verifying your identity.",
    );
  } else if (row.status === "rejected") {
    actionMessage = reasonMessage(
      row.failureReason,
      "Your identity verification wasn't approved.",
    );
  } else if (row.status === "reverification_required") {
    actionMessage = reasonMessage("reverification_required");
  } else if (row.status === "pending_review") {
    actionMessage = reasonMessage("manual_review");
  }

  return {
    id: row.id,
    idType: row.idType,
    maskedIdentifier: maskIdentifierLabel(row.idType, row.idLast4),
    status: row.status,
    statusLabel: KYC_STATUS_LABELS[row.status],
    livenessStatus: row.livenessStatus,
    livenessLabel: LIVENESS_STATUS_LABELS[row.livenessStatus],
    stage,
    attemptNo: row.attemptNo,
    canResume:
      row.status === "in_progress" || row.status === "action_required",
    requiresCode,
    requiresLiveness,
    codeVerified,
    actionMessage,
    nextStep: nextStepForKycStatus(row.status, stage),
    createdAt: row.createdAt.toISOString(),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    approvedAt: row.approvedAt?.toISOString() ?? null,
  };
}

function buildChallenge(
  row: KycRow,
  phoneE164: string | null,
): KycCodeStep | null {
  const state = parseFlowState(row);
  const requiresCode = state.requiresCode ?? inferRequiresCode(row);
  if (!requiresCode) {
    return null;
  }
  if (state.otpExpiresAt === undefined && state.stage !== "awaiting_code") {
    return null;
  }
  return {
    codeSent: state.stage === "awaiting_code",
    maskedDestination: maskPhoneE164(phoneE164),
    expiresAt: state.otpExpiresAt ?? null,
  };
}

async function callProvider<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof KycProviderError) {
      throw new KycError(
        502,
        "PROVIDER_ERROR",
        "We couldn't reach the identity verification service. You can try again, or check back later.",
      );
    }
    throw error;
  }
}

function assertProviderConfigured(provider: KycProvider): void {
  if (!provider.isConfigured()) {
    throw new KycError(
      503,
      "KYC_PROVIDER_UNAVAILABLE",
      "Identity verification is temporarily unavailable. You can try again later, or check back for updates.",
    );
  }
}

async function getLatestVerification(
  db: Database,
  userId: string,
): Promise<KycRow | undefined> {
  const [row] = await db
    .select()
    .from(schema.kycVerifications)
    .where(eq(schema.kycVerifications.userId, userId))
    .orderBy(
      desc(schema.kycVerifications.createdAt),
      desc(schema.kycVerifications.id),
    )
    .limit(1);
  return row;
}

async function getOwnedVerification(
  db: Database,
  userId: string,
  verificationId: string,
): Promise<KycRow> {
  const [row] = await db
    .select()
    .from(schema.kycVerifications)
    .where(
      and(
        eq(schema.kycVerifications.id, verificationId),
        eq(schema.kycVerifications.userId, userId),
      ),
    )
    .limit(1);
  if (!row) {
    // Do not reveal whether another user owns this id.
    throw new KycError(404, "NOT_FOUND", "Verification not found.");
  }
  assertResourceOwnership(row.userId, userId, "Verification not found.");
  return row;
}

function assertProfileTransition(from: KycStatus, to: KycStatus): void {
  if (from === to) return;
  if (!canTransitionKycStatus(from, to)) {
    throw new KycError(
      409,
      "INVALID_STATE",
      "Your verification status changed. Refresh and try again.",
    );
  }
}

function encryptStartIdentifier(
  flow: KycFlowConfig,
  data: {
    idType: KycIdType;
    identifier: string;
    documentType?: string;
    dateOfBirth?: string;
    address?: string;
  },
): string {
  if (data.idType === "international") {
    // Keep all sensitive international fields inside the encrypted payload.
    return encryptIdentifier(
      JSON.stringify({
        documentNumber: data.identifier,
        documentType: data.documentType ?? null,
        dateOfBirth: data.dateOfBirth ?? null,
        address: data.address ?? null,
      }),
    );
  }
  void flow;
  return encryptIdentifier(data.identifier);
}

function storedIdentifierMatches(
  row: KycRow,
  data: { idType: KycIdType; identifier: string },
): boolean {
  try {
    const decrypted = decryptIdentifier(row.encryptedIdentifier);
    if (row.idType === "international") {
      const parsed = JSON.parse(decrypted) as { documentNumber?: string };
      return parsed.documentNumber === data.identifier;
    }
    return decrypted === data.identifier;
  } catch {
    return false;
  }
}

async function writeAudit(
  tx: Transaction,
  input: {
    actorType: "user" | "system";
    actorId: string | null;
    action: string;
    entityId: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await writeAuditLog(tx, {
    actorType: input.actorType,
    actorId: input.actorId,
    action: input.action,
    entityType: "kyc_verification",
    entityId: input.entityId,
    metadata: input.metadata,
  });
}

function withProviderFlow(
  flow: KycFlowConfig,
  provider: KycProvider,
): KycFlowConfig {
  if (flow.requiresCode && !provider.requiresVerificationCode) {
    return {
      ...flow,
      requiresCode: false,
      instructions:
        flow.path === "nigeria"
          ? "Choose BVN or NIN, enter the 11-digit number, then complete a quick liveness check."
          : flow.instructions,
    };
  }
  return flow;
}

const START_LIMIT = { limit: 5, windowSeconds: 60 };
const CODE_LIMIT = { limit: 5, windowSeconds: 60 };
const CODE_RESEND_LIMIT = { limit: 3, windowSeconds: 60 };
const LIVENESS_LIMIT = { limit: 5, windowSeconds: 60 };

export async function getKycOverview(userId: string): Promise<KycOverview> {
  const db = getDb();
  const [user] = await db
    .select({ id: schema.users.id, emailVerified: schema.users.emailVerified })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!user) {
    throw new KycError(404, "NOT_FOUND", "Account not found.");
  }
  const profile = await getProfile(userId);
  const latest = await getLatestVerification(db, userId);
  const configuredFlow = getKycFlowConfig(profile.countryCode);
  const provider = getKycProvider();
  const flow = configuredFlow
    ? withProviderFlow(configuredFlow, provider)
    : null;
  const status = profile.kycStatus;
  const verification = latest ? toVerificationView(latest) : null;
  const stage = latest ? parseFlowState(latest).stage ?? null : null;

  return {
    status,
    statusLabel: KYC_STATUS_LABELS[status],
    livenessStatus: latest?.livenessStatus ?? "not_started",
    livenessLabel:
      LIVENESS_STATUS_LABELS[latest?.livenessStatus ?? "not_started"],
    idType: latest?.idType ?? null,
    maskedIdentifier: latest
      ? maskIdentifierLabel(latest.idType, latest.idLast4)
      : null,
    actionMessage: verification?.actionMessage ?? null,
    nextStep:
      verification?.nextStep ?? nextStepForKycStatus(status, stage),
    canStart: Boolean(
      profile.complete &&
        user.emailVerified &&
        flow &&
        status !== "approved" &&
        status !== "pending_review",
    ),
    flow,
    verification,
  };
}

export async function startVerification(
  userId: string,
  body: unknown,
  provider: KycProvider = getKycProvider(),
): Promise<{
  verification: KycVerificationView;
  challenge: KycCodeStep | null;
  resumed: boolean;
  created: boolean;
}> {
  assertProviderConfigured(provider);
  const db = getDb();
  const [user] = await db
    .select({
      id: schema.users.id,
      firstName: schema.users.firstName,
      lastName: schema.users.lastName,
      emailVerified: schema.users.emailVerified,
    })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!user) {
    throw new KycError(404, "NOT_FOUND", "Account not found.");
  }
  if (!user.emailVerified) {
    throw new KycError(
      403,
      "EMAIL_NOT_VERIFIED",
      "Verify your email address before starting identity verification.",
    );
  }

  const profile = await getProfile(userId);
  const flow = getKycFlowConfig(profile.countryCode);
  if (!profile.complete || !flow) {
    throw new KycError(
      409,
      "PROFILE_INCOMPLETE",
      "Complete your profile before starting identity verification.",
    );
  }
  if (profile.kycStatus === "approved") {
    throw new KycError(
      409,
      "ALREADY_APPROVED",
      "Your identity is already verified.",
    );
  }
  if (profile.kycStatus === "pending_review") {
    throw new KycError(
      409,
      "VERIFICATION_PENDING_REVIEW",
      "Your identity verification is already pending review.",
    );
  }

  const parsed = validateKycStartInput(profile.countryCode, body);
  if (!parsed.ok) {
    throw new KycError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      parsed.fields,
    );
  }
  const input = parsed.data;

  const latest = await getLatestVerification(db, userId);
  if (latest) {
    if (latest.status === "pending_review") {
      throw new KycError(
        409,
        "VERIFICATION_PENDING_REVIEW",
        "Your identity verification is already pending review.",
      );
    }
    if (
      (latest.status === "in_progress" || latest.status === "action_required") &&
      latest.idType === input.idType &&
      storedIdentifierMatches(latest, input)
    ) {
      return {
        verification: toVerificationView(latest),
        challenge: buildChallenge(latest, profile.phoneE164),
        resumed: true,
        created: false,
      };
    }
    if (latest.status === "in_progress" || latest.status === "action_required") {
      throw new KycError(
        409,
        "VERIFICATION_IN_PROGRESS",
        "Finish your current verification before switching verification method.",
      );
    }
  }

  const limit = await consumeRateLimit(`kyc:start:${userId}`, START_LIMIT);
  if (!limit.allowed) {
    throw new KycError(
      429,
      "RATE_LIMITED",
      "Too many verification attempts. Please wait a moment and try again.",
      undefined,
      limit.retryAfterSeconds,
    );
  }

  const identity = await callProvider(() =>
    provider.verifyIdentity({
      countryCode: flow.countryCode,
      idType: input.idType,
      identifier: input.identifier,
      firstName: user.firstName,
      lastName: user.lastName,
      documentType: input.documentType,
      dateOfBirth: input.dateOfBirth,
      address: input.address,
    }),
  );

  if (identity.outcome === "not_found" || identity.outcome === "mismatch") {
    const label =
      flow.identifiers.find((item) => item.idType === input.idType)?.label ??
      "document number";
    const baseMessage =
      input.idType === "international"
        ? "Check the document number and try again."
        : `Check the ${label} and try again.`;
    const sandboxValue =
      input.idType === "bvn" || input.idType === "nin"
        ? getSandboxTestIdentifiers(
            env.KYC_PROVIDER,
            env.KYC_API_BASE_URL,
          )?.[input.idType]
        : undefined;
    throw new KycError(
      422,
      "IDENTITY_CHECK_FAILED",
      "We couldn't verify those details. Check them and try again.",
      {
        identifier: sandboxValue
          ? `${baseMessage} In the Dojah sandbox, use test ${label} ${sandboxValue}.`
          : baseMessage,
      },
    );
  }

  const attemptNo = latest ? latest.attemptNo + 1 : 1;
  const providerReference = `ps-kyc-${randomUUID()}`;
  const now = new Date();
  const manualReview =
    flow.manualReview || identity.outcome === "manual_review";
  const requiresCode =
    flow.requiresCode && provider.requiresVerificationCode && !manualReview;
  const requiresLiveness = flow.requiresLiveness && !manualReview;

  let otpReference: string | undefined;
  let expiresAt: Date | null = null;
  let targetStatus: KycStatus = "in_progress";
  let stage: KycStage;

  if (manualReview) {
    targetStatus = "pending_review";
    stage = "pending_review";
  } else if (requiresCode) {
    if (!profile.phoneE164) {
      throw new KycError(
        409,
        "PROFILE_INCOMPLETE",
        "Add a phone number to your profile before starting identity verification.",
      );
    }
    const codeResult = await callProvider(() =>
      provider.sendCode({
        destination: profile.phoneE164 as string,
        reference: providerReference,
      }),
    );
    otpReference = codeResult.reference;
    expiresAt = codeResult.expiresAt;
    stage = "awaiting_code";
  } else if (requiresLiveness) {
    stage = "awaiting_liveness";
  } else {
    targetStatus = "pending_review";
    stage = "pending_review";
  }

  assertProfileTransition(profile.kycStatus, targetStatus);

  const state: KycFlowState = {
    stage,
    ...(otpReference ? { otpReference } : {}),
    otpSentAt: expiresAt ? now.toISOString() : null,
    otpExpiresAt: expiresAt ? expiresAt.toISOString() : null,
    codeVerified: !requiresCode,
    codeVerifiedAt: !requiresCode ? now.toISOString() : null,
    identityVerified: !manualReview,
    requiresCode,
    requiresLiveness,
    manualReview,
    ...(input.documentType ? { documentType: input.documentType } : {}),
    livenessAttempts: 0,
  };

  const createdRow = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.kycVerifications)
      .values({
        userId,
        provider: provider.name,
        providerReference,
        idType: input.idType,
        idLast4: lastFour(input.identifier),
        encryptedIdentifier: encryptStartIdentifier(flow, input),
        status: targetStatus,
        livenessStatus: "not_started",
        providerPayload: state as unknown as Record<string, unknown>,
        attemptNo,
        submittedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await tx
      .update(schema.userProfiles)
      .set({ kycStatus: targetStatus, updatedAt: now })
      .where(eq(schema.userProfiles.userId, userId));

    await writeAudit(tx, {
      actorType: "user",
      actorId: userId,
      action: "kyc.started",
      entityId: row.id,
      metadata: {
        idType: input.idType,
        attemptNo,
        countryCode: flow.countryCode,
        status: targetStatus,
        manualReview,
      },
    });
    return row;
  });

  return {
    verification: toVerificationView(createdRow),
    challenge:
      requiresCode && expiresAt
        ? {
            codeSent: true,
            maskedDestination: maskPhoneE164(profile.phoneE164),
            expiresAt: expiresAt.toISOString(),
          }
        : null,
    resumed: false,
    created: true,
  };
}

function normalizeCodeBody(body: unknown): string {
  const record =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const code = typeof record.code === "string" ? record.code.trim() : "";
  if (!/^\d{4,10}$/.test(code)) {
    throw new KycError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { code: "Enter the 4-10 digit code we sent you." },
    );
  }
  return code;
}

export async function submitVerificationCode(
  userId: string,
  verificationId: string,
  body: unknown,
  provider: KycProvider = getKycProvider(),
): Promise<{ verification: KycVerificationView }> {
  assertProviderConfigured(provider);
  const code = normalizeCodeBody(body);
  const db = getDb();
  const row = await getOwnedVerification(db, userId, verificationId);
  const state = parseFlowState(row);
  const requiresCode = state.requiresCode ?? inferRequiresCode(row);
  const requiresLiveness =
    state.requiresLiveness ?? inferRequiresLiveness(row);

  if (!requiresCode) {
    throw new KycError(
      409,
      "INVALID_STATE",
      "This verification doesn't need a code.",
    );
  }
  if (row.status === "in_progress" && state.codeVerified) {
    return { verification: toVerificationView(row) };
  }
  if (row.status !== "in_progress" || state.stage !== "awaiting_code") {
    throw new KycError(
      409,
      "INVALID_STATE",
      "This verification can no longer accept a code.",
    );
  }
  if (
    !state.otpExpiresAt ||
    !state.otpReference ||
    Date.parse(state.otpExpiresAt) <= Date.now()
  ) {
    throw new KycError(
      400,
      "CODE_EXPIRED",
      "That code has expired. Request a new code and try again.",
    );
  }

  const limit = await consumeRateLimit(`kyc:code:${verificationId}`, CODE_LIMIT);
  if (!limit.allowed) {
    throw new KycError(
      429,
      "RATE_LIMITED",
      "Too many code attempts. Please wait a moment and try again.",
      undefined,
      limit.retryAfterSeconds,
    );
  }

  const result = await callProvider(() =>
    provider.verifyCode({ code, reference: state.otpReference as string }),
  );
  if (result.expired) {
    throw new KycError(
      400,
      "CODE_EXPIRED",
      "That code has expired. Request a new code and try again.",
    );
  }
  if (!result.valid) {
    throw new KycError(
      400,
      "INVALID_CODE",
      "That code is incorrect. Check it and try again.",
    );
  }

  const now = new Date();
  const nextState: KycFlowState = {
    ...state,
    codeVerified: true,
    codeVerifiedAt: now.toISOString(),
    stage: requiresLiveness ? "awaiting_liveness" : "pending_review",
  };

  let updated: KycRow;
  if (requiresLiveness) {
    [updated] = await db
      .update(schema.kycVerifications)
      .set({
        providerPayload: nextState as unknown as Record<string, unknown>,
        updatedAt: now,
      })
      .where(eq(schema.kycVerifications.id, verificationId))
      .returning();
    await db.transaction(async (tx) => {
      await writeAudit(tx, {
        actorType: "user",
        actorId: userId,
        action: "kyc.code_verified",
        entityId: verificationId,
        metadata: { idType: row.idType },
      });
    });
  } else {
    const mapped = mapProviderStatusEvent({
      status: "pending_review",
      livenessPassed: null,
    });
    const applied = await applyProviderUpdate({
      verificationId,
      mapped,
      source: "code",
      actorId: userId,
      payloadPatch: () => nextState,
    });
    updated = applied.row;
    await db.transaction(async (tx) => {
      await writeAudit(tx, {
        actorType: "user",
        actorId: userId,
        action: "kyc.code_verified",
        entityId: verificationId,
        metadata: { idType: row.idType },
      });
    });
  }

  return { verification: toVerificationView(updated) };
}

export async function resendVerificationCode(
  userId: string,
  verificationId: string,
  provider: KycProvider = getKycProvider(),
): Promise<{ verification: KycVerificationView; challenge: KycCodeStep }> {
  assertProviderConfigured(provider);
  const db = getDb();
  const row = await getOwnedVerification(db, userId, verificationId);
  const state = parseFlowState(row);
  const requiresCode = state.requiresCode ?? inferRequiresCode(row);
  if (!requiresCode) {
    throw new KycError(
      409,
      "INVALID_STATE",
      "This verification doesn't need a code.",
    );
  }
  if (row.status === "in_progress" && state.codeVerified) {
    throw new KycError(
      409,
      "INVALID_STATE",
      "Your code is already verified. Continue to the next step.",
    );
  }
  if (row.status !== "in_progress" || state.stage !== "awaiting_code") {
    throw new KycError(
      409,
      "INVALID_STATE",
      "There is no verification code to resend.",
    );
  }
  const limit = await consumeRateLimit(
    `kyc:code-resend:${verificationId}`,
    CODE_RESEND_LIMIT,
  );
  if (!limit.allowed) {
    throw new KycError(
      429,
      "RATE_LIMITED",
      "Too many code requests. Please wait a moment and try again.",
      undefined,
      limit.retryAfterSeconds,
    );
  }
  const profile = await getProfile(userId);
  if (!profile.phoneE164) {
    throw new KycError(
      409,
      "PROFILE_INCOMPLETE",
      "Add a phone number to your profile before requesting a code.",
    );
  }
  const codeResult = await callProvider(() =>
    provider.sendCode({
      destination: profile.phoneE164 as string,
      reference: row.providerReference ?? row.id,
    }),
  );
  const now = new Date();
  const nextState: KycFlowState = {
    ...state,
    otpReference: codeResult.reference,
    otpSentAt: now.toISOString(),
    otpExpiresAt: codeResult.expiresAt.toISOString(),
    stage: "awaiting_code",
  };
  const [updated] = await db
    .update(schema.kycVerifications)
    .set({
      providerPayload: nextState as unknown as Record<string, unknown>,
      updatedAt: now,
    })
    .where(eq(schema.kycVerifications.id, verificationId))
    .returning();
  await db.transaction(async (tx) => {
    await writeAudit(tx, {
      actorType: "user",
      actorId: userId,
      action: "kyc.code_resent",
      entityId: verificationId,
      metadata: { idType: row.idType },
    });
  });
  return {
    verification: toVerificationView(updated),
    challenge: {
      codeSent: true,
      maskedDestination: maskPhoneE164(profile.phoneE164),
      expiresAt: codeResult.expiresAt.toISOString(),
    },
  };
}

function normalizeSelfieBody(body: unknown): string {
  const record =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const rawInput = typeof record.image === "string" ? record.image.trim() : "";
  const withoutPrefix = rawInput.replace(
    /^data:image\/(?:jpeg|jpg|png|webp);base64,/i,
    "",
  );
  const isBase64 =
    /^[A-Za-z0-9+/]+={0,2}$/.test(withoutPrefix) &&
    withoutPrefix.length >= 16 &&
    withoutPrefix.length <= 6_000_000;
  let decodedLength = 0;
  if (isBase64) {
    try {
      decodedLength = Buffer.from(withoutPrefix, "base64").length;
    } catch {
      decodedLength = 0;
    }
  }
  if (!isBase64 || decodedLength < 16) {
    throw new KycError(
      400,
      "VALIDATION_ERROR",
      "Please check the highlighted fields.",
      { image: "Capture a clear selfie before continuing." },
    );
  }
  return withoutPrefix;
}

export async function submitLiveness(
  userId: string,
  verificationId: string,
  body: unknown,
  provider: KycProvider = getKycProvider(),
): Promise<{ verification: KycVerificationView }> {
  assertProviderConfigured(provider);
  const image = normalizeSelfieBody(body);
  const db = getDb();
  let row = await getOwnedVerification(db, userId, verificationId);
  const state = parseFlowState(row);
  const requiresCode = state.requiresCode ?? inferRequiresCode(row);
  const requiresLiveness =
    state.requiresLiveness ?? inferRequiresLiveness(row);

  if (row.status === "approved") {
    throw new KycError(
      409,
      "ALREADY_APPROVED",
      "Your identity is already verified.",
    );
  }
  if (row.status === "pending_review") {
    throw new KycError(
      409,
      "VERIFICATION_PENDING_REVIEW",
      "Your identity verification is pending review.",
    );
  }
  if (row.status === "rejected") {
    throw new KycError(
      409,
      "VERIFICATION_REJECTED",
      "Start a new verification to try again.",
    );
  }
  if (row.status === "reverification_required") {
    throw new KycError(
      409,
      "VERIFICATION_REQUIRED",
      "Start a new verification to continue.",
    );
  }
  if (row.status !== "in_progress" && row.status !== "action_required") {
    throw new KycError(409, "INVALID_STATE", "Continue your verification first.");
  }
  if (!requiresLiveness) {
    throw new KycError(
      409,
      "INVALID_STATE",
      "This verification doesn't need a liveness check.",
    );
  }
  if (requiresCode && !state.codeVerified) {
    throw new KycError(
      409,
      "CODE_REQUIRED",
      "Enter the verification code before completing liveness.",
    );
  }

  const limit = await consumeRateLimit(
    `kyc:liveness:${verificationId}`,
    LIVENESS_LIMIT,
  );
  if (!limit.allowed) {
    throw new KycError(
      429,
      "RATE_LIMITED",
      "Too many liveness attempts. Please wait a moment and try again.",
      undefined,
      limit.retryAfterSeconds,
    );
  }

  // Retrying after action_required moves back through in_progress first, per
  // the KYC state machine.
  if (row.status === "action_required") {
    const now = new Date();
    const retryState: KycFlowState = {
      ...parseFlowState(row),
      stage: "awaiting_liveness",
    };
    row = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(schema.kycVerifications)
        .set({
          status: "in_progress",
          livenessStatus: "pending",
          actionReason: null,
          providerPayload: retryState as unknown as Record<string, unknown>,
          updatedAt: now,
        })
        .where(eq(schema.kycVerifications.id, verificationId))
        .returning();
      await tx
        .update(schema.userProfiles)
        .set({ kycStatus: "in_progress", updatedAt: now })
        .where(eq(schema.userProfiles.userId, userId));
      await writeAudit(tx, {
        actorType: "user",
        actorId: userId,
        action: "kyc.status_updated",
        entityId: verificationId,
        metadata: {
          fromStatus: "action_required",
          toStatus: "in_progress",
          livenessStatus: "pending",
          source: "liveness_retry",
        },
      });
      return updated;
    });
  }

  const profile = await getProfile(userId);
  const flow = getKycFlowConfig(profile.countryCode);
  const identifier = decryptIdentifier(row.encryptedIdentifier);

  const result = await callProvider(() =>
    provider.verifyLiveness({
      countryCode: flow?.countryCode ?? "NG",
      idType: row.idType,
      identifier,
      selfieImage: image,
      reference: row.providerReference ?? row.id,
    }),
  );

  const mapped = mapProviderStatusEvent(result);
  const previousAttempts = parseFlowState(row).livenessAttempts ?? 0;
  const applied = await applyProviderUpdate({
    verificationId,
    mapped,
    source: "liveness",
    actorId: userId,
    payloadPatch: (current) => ({
      ...current,
      livenessAttempts: previousAttempts + 1,
      lastLivenessAt: new Date().toISOString(),
    }),
  });

  return { verification: toVerificationView(applied.row) };
}

interface ApplyProviderUpdateInput {
  verificationId: string;
  mapped: MappedProviderStatus;
  source: "liveness" | "webhook" | "poll" | "code";
  actorId: string | null;
  payloadPatch?: (state: KycFlowState) => KycFlowState;
}

async function applyProviderUpdate(
  input: ApplyProviderUpdateInput,
): Promise<{ row: KycRow; applied: boolean; previousStatus: KycStatus }> {
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(schema.kycVerifications)
      .where(eq(schema.kycVerifications.id, input.verificationId))
      .limit(1)
      .for("update");
    if (!row) {
      throw new KycError(404, "NOT_FOUND", "Verification not found.");
    }
    const previousStatus = row.status;
    const nextStatus = input.mapped.status;

    if (nextStatus === previousStatus) {
      return { row, applied: false, previousStatus };
    }
    if (!canTransitionKycStatus(previousStatus, nextStatus)) {
      // Out-of-order or stale provider update: keep current state.
      return { row, applied: false, previousStatus };
    }

    const now = new Date();
    const currentState = parseFlowState(row);
    const patched = input.payloadPatch
      ? input.payloadPatch(currentState)
      : currentState;
    const requiresLiveness =
      patched.requiresLiveness ?? inferRequiresLiveness(row);
    const nextState: KycFlowState = {
      ...patched,
      stage: stageForStatus(
        nextStatus,
        Boolean(patched.codeVerified),
        requiresLiveness,
      ),
    };

    const reason =
      nextStatus === "rejected"
        ? input.mapped.failureReason ?? "verification_failed"
        : nextStatus === "action_required"
          ? input.mapped.actionReason ?? "additional_information_required"
          : nextStatus === "reverification_required"
            ? "reverification_required"
            : null;

    const [updated] = await tx
      .update(schema.kycVerifications)
      .set({
        status: nextStatus,
        livenessStatus: input.mapped.livenessStatus,
        actionReason:
          nextStatus === "action_required"
            ? input.mapped.actionReason ?? "additional_information_required"
            : nextStatus === "reverification_required"
              ? "reverification_required"
              : null,
        failureReason:
          nextStatus === "rejected"
            ? input.mapped.failureReason ?? "verification_failed"
            : null,
        approvedAt:
          nextStatus === "approved" ? row.approvedAt ?? now : row.approvedAt,
        providerPayload: nextState as unknown as Record<string, unknown>,
        updatedAt: now,
      })
      .where(eq(schema.kycVerifications.id, input.verificationId))
      .returning();

    await tx
      .update(schema.userProfiles)
      .set({ kycStatus: nextStatus, updatedAt: now })
      .where(eq(schema.userProfiles.userId, row.userId));

    await writeAudit(tx, {
      actorType: input.source === "liveness" ? "user" : "system",
      actorId: input.source === "liveness" ? input.actorId : null,
      action: "kyc.status_updated",
      entityId: row.id,
      metadata: {
        fromStatus: previousStatus,
        toStatus: nextStatus,
        livenessStatus: input.mapped.livenessStatus,
        source: input.source,
        ...(reason ? { reason: sanitizeReason(reason) } : {}),
      },
    });

    return { row: updated, applied: true, previousStatus };
  });

  const resultStatus = result.row.status;
  if (
    result.applied &&
    (resultStatus === "approved" ||
      resultStatus === "rejected" ||
      resultStatus === "action_required" ||
      resultStatus === "reverification_required")
  ) {
    await notifyKycResult({
      userId: result.row.userId,
      verificationId: result.row.id,
      status: resultStatus as KycResultNotificationStatus,
    });
  }

  return result;
}

export async function getVerificationForUser(
  userId: string,
  verificationId: string,
  options: { refresh?: boolean; provider?: KycProvider } = {},
): Promise<{ verification: KycVerificationView }> {
  const db = getDb();
  let row = await getOwnedVerification(db, userId, verificationId);

  if (
    options.refresh &&
    row.status === "pending_review" &&
    row.providerReference
  ) {
    const provider = options.provider ?? getKycProvider();
    assertProviderConfigured(provider);
    const event = await callProvider(() =>
      provider.getVerification({
        reference: row.providerReference as string,
      }),
    );
    if (event) {
      const mapped = mapProviderStatusEvent(event);
      const applied = await applyProviderUpdate({
        verificationId: row.id,
        mapped,
        source: "poll",
        actorId: null,
      });
      row = applied.row;
    }
  }

  return { verification: toVerificationView(row) };
}

export async function handleProviderWebhook(
  rawBody: string,
  headers: Headers,
  provider: KycProvider = getKycProvider(),
): Promise<{ received: true; duplicate?: boolean; ignored?: boolean }> {
  if (rawBody.length > 256_000) {
    throw new KycError(413, "PAYLOAD_TOO_LARGE", "Webhook payload is too large.");
  }
  if (!provider.verifyWebhook(rawBody, headers)) {
    throw new KycError(401, "INVALID_SIGNATURE", "Invalid webhook signature.");
  }
  const event = provider.parseWebhook(rawBody);
  if (!event) {
    throw new KycError(400, "INVALID_PAYLOAD", "Unsupported webhook payload.");
  }

  const db = getDb();
  const eventId =
    headers.get("x-dojah-event-id")?.trim() ||
    event.eventId ||
    `${event.reference}:${event.status.status}`;
  const sanitizedPayload: Record<string, unknown> = {
    reference: event.reference,
    status: event.status.status,
    eventType: event.eventType,
    ...(typeof event.status.livenessPassed === "boolean"
      ? { livenessPassed: event.status.livenessPassed }
      : {}),
    ...(typeof event.status.identityMatched === "boolean"
      ? { identityMatched: event.status.identityMatched }
      : {}),
    ...(event.status.reason
      ? { reason: sanitizeReason(event.status.reason) }
      : {}),
  };

  const insertedRows = await db
    .insert(schema.webhookEvents)
    .values({
      provider: provider.name,
      eventId,
      eventType: event.eventType,
      payload: sanitizedPayload,
      status: "processing",
      attempts: 1,
    })
    .onConflictDoNothing({
      target: [schema.webhookEvents.provider, schema.webhookEvents.eventId],
    })
    .returning();

  let webhookRow = insertedRows[0];
  if (!webhookRow) {
    const [existing] = await db
      .select()
      .from(schema.webhookEvents)
      .where(
        and(
          eq(schema.webhookEvents.provider, provider.name),
          eq(schema.webhookEvents.eventId, eventId),
        ),
      )
      .limit(1);
    if (!existing) {
      throw new KycError(500, "INTERNAL_ERROR", "Unable to record webhook.");
    }
    if (existing.status === "processed" || existing.status === "ignored") {
      return { received: true, duplicate: true };
    }
    const [retrying] = await db
      .update(schema.webhookEvents)
      .set({
        status: "processing",
        attempts: existing.attempts + 1,
        lastError: null,
      })
      .where(eq(schema.webhookEvents.id, existing.id))
      .returning();
    webhookRow = retrying;
  }

  try {
    const [row] = await db
      .select()
      .from(schema.kycVerifications)
      .where(eq(schema.kycVerifications.providerReference, event.reference))
      .limit(1);
    if (!row) {
      await db
        .update(schema.webhookEvents)
        .set({ status: "ignored", processedAt: new Date() })
        .where(eq(schema.webhookEvents.id, webhookRow.id));
      return { received: true, ignored: true };
    }

    const mapped = mapProviderStatusEvent(event.status);
    const result = await applyProviderUpdate({
      verificationId: row.id,
      mapped,
      source: "webhook",
      actorId: null,
    });
    await db
      .update(schema.webhookEvents)
      .set({
        status: result.applied ? "processed" : "ignored",
        processedAt: new Date(),
      })
      .where(eq(schema.webhookEvents.id, webhookRow.id));
    return result.applied
      ? { received: true }
      : { received: true, ignored: true };
  } catch (error) {
    await db
      .update(schema.webhookEvents)
      .set({ status: "failed", lastError: "processing_error" })
      .where(eq(schema.webhookEvents.id, webhookRow.id));
    throw error;
  }
}

/**
 * Convenience for onboarding tests/services: merges KYC overview with the
 * onboarding computation without exposing provider payloads.
 */
export type { OnboardingStatusView };
