import "server-only";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { getProfile } from "@/lib/profile/service";
import {
  computeOnboarding,
  type LatestKycInput,
  type OnboardingStatusView,
} from "@/lib/onboarding/steps";

export async function getOnboardingStatus(
  userId: string,
): Promise<OnboardingStatusView> {
  const db = getDb();
  const [user] = await db
    .select({
      id: schema.users.id,
      email: schema.users.email,
      emailVerified: schema.users.emailVerified,
    })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!user) {
    throw new Error("User not found");
  }

  const [profile, [latestKycRow]] = await Promise.all([
    getProfile(userId),
    db
      .select({
        idType: schema.kycVerifications.idType,
        idLast4: schema.kycVerifications.idLast4,
        status: schema.kycVerifications.status,
        livenessStatus: schema.kycVerifications.livenessStatus,
      })
      .from(schema.kycVerifications)
      .where(eq(schema.kycVerifications.userId, userId))
      .orderBy(desc(schema.kycVerifications.createdAt))
      .limit(1),
  ]);

  const latestKyc: LatestKycInput | null = latestKycRow
    ? {
        idType: latestKycRow.idType,
        idLast4: latestKycRow.idLast4,
        status: latestKycRow.status,
        livenessStatus: latestKycRow.livenessStatus,
      }
    : null;

  return computeOnboarding({
    email: user.email,
    emailVerified: user.emailVerified,
    profile: {
      countryCode: profile.countryCode,
      countryName: profile.countryName,
      phoneE164: profile.phoneE164,
      kycStatus: profile.kycStatus,
    },
    latestKyc,
  });
}
