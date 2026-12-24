import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { getCountry } from "@/lib/profile/countries";
import { computeNextExpectedSalaryDate } from "@/lib/profile/expected-salary";
import { writeAuditLog } from "@/lib/security/audit";

export type KycStatus = (typeof schema.kycStatusEnum.enumValues)[number];

export interface ProfileView {
  countryCode: string | null;
  countryName: string | null;
  phone: string | null;
  phoneE164: string | null;
  expectedSalaryDay: number | null;
  nextExpectedSalaryDate: string | null;
  kycStatus: KycStatus;
  notifySalaryReceived: boolean;
  notifySplitSummary: boolean;
  notifyReceipts: boolean;
  complete: boolean;
}

type ProfileRow = typeof schema.userProfiles.$inferSelect;

function nextExpectedDate(day: number | null): string | null {
  return day === null ? null : computeNextExpectedSalaryDate(day);
}

function toView(row: ProfileRow | undefined): ProfileView {
  if (!row) {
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
    };
  }
  const country = getCountry(row.countryCode);
  return {
    countryCode: row.countryCode,
    countryName: country?.name ?? null,
    phone: row.phone,
    phoneE164: row.phoneE164,
    expectedSalaryDay: row.expectedSalaryDay,
    nextExpectedSalaryDate: nextExpectedDate(row.expectedSalaryDay),
    kycStatus: row.kycStatus,
    notifySalaryReceived: row.notifySalaryReceived,
    notifySplitSummary: row.notifySplitSummary,
    notifyReceipts: row.notifyReceipts,
    complete: Boolean(country && row.phoneE164),
  };
}

export async function getProfile(userId: string): Promise<ProfileView> {
  const [row] = await getDb()
    .select()
    .from(schema.userProfiles)
    .where(eq(schema.userProfiles.userId, userId))
    .limit(1);
  return toView(row);
}

export async function saveProfile(
  userId: string,
  input: {
    countryCode: string;
    phone: string;
    phoneE164: string;
    expectedSalaryDay?: number | null;
  },
): Promise<ProfileView> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const updateValues: Partial<typeof schema.userProfiles.$inferInsert> = {
      countryCode: input.countryCode,
      phone: input.phone,
      phoneE164: input.phoneE164,
      updatedAt: new Date(),
    };
    if (input.expectedSalaryDay !== undefined) {
      updateValues.expectedSalaryDay = input.expectedSalaryDay;
    }

    const [row] = await tx
      .insert(schema.userProfiles)
      .values({
        userId,
        countryCode: input.countryCode,
        phone: input.phone,
        phoneE164: input.phoneE164,
        expectedSalaryDay: input.expectedSalaryDay ?? null,
      })
      .onConflictDoUpdate({
        target: schema.userProfiles.userId,
        set: updateValues,
      })
      .returning();

    await writeAuditLog(tx, {
      actorType: "user",
      actorId: userId,
      action: "profile.updated",
      entityType: "user_profile",
      entityId: userId,
      // Never log the phone number itself in audit metadata.
      metadata: {
        countryCode: input.countryCode,
        ...(input.expectedSalaryDay !== undefined
          ? { expectedSalaryDay: input.expectedSalaryDay }
          : {}),
      },
    });

    return toView(row);
  });
}

/**
 * Save or clear the display-only expected salary day. This only updates the
 * profile preference; it never confirms a salary payment or triggers a split.
 */
export async function setExpectedSalaryDay(
  userId: string,
  expectedSalaryDay: number | null,
): Promise<ProfileView> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.userProfiles)
      .values({
        userId,
        expectedSalaryDay,
      })
      .onConflictDoUpdate({
        target: schema.userProfiles.userId,
        set: {
          expectedSalaryDay,
          updatedAt: new Date(),
        },
      })
      .returning();

    await writeAuditLog(tx, {
      actorType: "user",
      actorId: userId,
      action: "profile.expected_salary_day_updated",
      entityType: "user_profile",
      entityId: userId,
      metadata: { expectedSalaryDay },
    });

    return toView(row);
  });
}

/**
 * Save optional email preferences. These preferences never change how money
 * moves or whether a split runs; mandatory security and service notices stay
 * outside these toggles.
 */
export async function updateNotificationPreferences(
  userId: string,
  input: {
    notifySalaryReceived: boolean;
    notifySplitSummary: boolean;
    notifyReceipts: boolean;
  },
): Promise<ProfileView> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.userProfiles)
      .values({
        userId,
        notifySalaryReceived: input.notifySalaryReceived,
        notifySplitSummary: input.notifySplitSummary,
        notifyReceipts: input.notifyReceipts,
      })
      .onConflictDoUpdate({
        target: schema.userProfiles.userId,
        set: {
          notifySalaryReceived: input.notifySalaryReceived,
          notifySplitSummary: input.notifySplitSummary,
          notifyReceipts: input.notifyReceipts,
          updatedAt: new Date(),
        },
      })
      .returning();

    await writeAuditLog(tx, {
      actorType: "user",
      actorId: userId,
      action: "profile.notification_preferences_updated",
      entityType: "user_profile",
      entityId: userId,
      metadata: {
        notifySalaryReceived: input.notifySalaryReceived,
        notifySplitSummary: input.notifySplitSummary,
        notifyReceipts: input.notifyReceipts,
      },
    });

    return toView(row);
  });
}
