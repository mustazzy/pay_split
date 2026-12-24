import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import type { AdminProfileUpdateInput } from "./validation";

export interface AdminProfileView {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  role: "admin" | "customer";
  emailVerified: boolean;
}

export async function getAdminProfile(
  userId: string,
): Promise<AdminProfileView | null> {
  const db = getDb();
  const [row] = await db
    .select({
      userId: schema.users.id,
      firstName: schema.users.firstName,
      lastName: schema.users.lastName,
      email: schema.users.email,
      phone: schema.userProfiles.phone,
      role: schema.users.role,
      emailVerified: schema.users.emailVerified,
    })
    .from(schema.users)
    .leftJoin(
      schema.userProfiles,
      eq(schema.userProfiles.userId, schema.users.id),
    )
    .where(eq(schema.users.id, userId))
    .limit(1);

  return row ?? null;
}

export async function updateAdminProfile(
  userId: string,
  input: AdminProfileUpdateInput,
): Promise<AdminProfileView> {
  const db = getDb();
  const now = new Date();

  await db.transaction(async (tx) => {
    await tx
      .update(schema.users)
      .set({
        firstName: input.firstName,
        lastName: input.lastName,
        name: `${input.firstName} ${input.lastName}`,
        updatedAt: now,
      })
      .where(eq(schema.users.id, userId));

    await tx
      .insert(schema.userProfiles)
      .values({
        userId,
        phone: input.phone,
        phoneE164: input.phone,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.userProfiles.userId,
        set: {
          phone: input.phone,
          phoneE164: input.phone,
          updatedAt: now,
        },
      });
  });

  const profile = await getAdminProfile(userId);
  if (!profile) {
    throw new Error("Admin profile missing after update");
  }
  return profile;
}
