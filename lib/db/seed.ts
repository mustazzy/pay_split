import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { z } from "zod";
import { PLATFORM_LEDGER_ACCOUNTS } from "../ledger/constants";
import * as schema from "./schema";

export const adminSeedSchema = z.object({
  email: z.email(),
  password: z.string().min(8),
  firstName: z.string().trim().min(1),
  lastName: z.string().trim().min(1),
  phone: z.string().trim().min(1),
});

export type AdminSeedInput = z.infer<typeof adminSeedSchema>;

export interface SeedResult {
  admin: { userId: string; email: string; created: boolean };
  platformAccountsSeeded: string[];
}

/**
 * Idempotently ensure the admin user exists (users.role='admin' + Better Auth
 * credential account) and the platform ledger accounts exist.
 */
export async function seedDatabase(
  databaseUrl: string,
  input: AdminSeedInput,
): Promise<SeedResult> {
  const parsed = adminSeedSchema.parse(input);
  const email = parsed.email.trim().toLowerCase();
  const fullName = `${parsed.firstName} ${parsed.lastName}`;
  const passwordHash = await hashPassword(parsed.password);

  const client = postgres(databaseUrl, {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });

  try {
    const db = drizzle(client, { schema });

    const admin = await db.transaction(async (tx) => {
      const now = new Date();
      const [existingUser] = await tx
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, email))
        .limit(1);

      let userId: string;
      let created: boolean;

      if (existingUser) {
        userId = existingUser.id;
        created = false;
        await tx
          .update(schema.users)
          .set({
            firstName: parsed.firstName,
            lastName: parsed.lastName,
            name: fullName,
            role: "admin",
            emailVerified: true,
            updatedAt: now,
          })
          .where(eq(schema.users.id, userId));
      } else {
        userId = randomUUID();
        created = true;
        await tx.insert(schema.users).values({
          id: userId,
          email,
          firstName: parsed.firstName,
          lastName: parsed.lastName,
          name: fullName,
          emailVerified: true,
          role: "admin",
          createdAt: now,
          updatedAt: now,
        });
      }

      const [existingAccount] = await tx
        .select()
        .from(schema.authAccounts)
        .where(
          and(
            eq(schema.authAccounts.providerId, "credential"),
            eq(schema.authAccounts.accountId, userId),
          ),
        )
        .limit(1);

      if (existingAccount) {
        await tx
          .update(schema.authAccounts)
          .set({ password: passwordHash, updatedAt: now })
          .where(eq(schema.authAccounts.id, existingAccount.id));
      } else {
        await tx.insert(schema.authAccounts).values({
          id: randomUUID(),
          accountId: userId,
          providerId: "credential",
          userId,
          password: passwordHash,
          createdAt: now,
          updatedAt: now,
        });
      }

      const [existingProfile] = await tx
        .select()
        .from(schema.userProfiles)
        .where(eq(schema.userProfiles.userId, userId))
        .limit(1);

      if (existingProfile) {
        await tx
          .update(schema.userProfiles)
          .set({
            phone: parsed.phone,
            phoneE164: parsed.phone,
            updatedAt: now,
          })
          .where(eq(schema.userProfiles.userId, userId));
      } else {
        await tx.insert(schema.userProfiles).values({
          userId,
          phone: parsed.phone,
          phoneE164: parsed.phone,
          createdAt: now,
          updatedAt: now,
        });
      }

      return { userId, email, created };
    });

    const insertedAccounts = await db
      .insert(schema.ledgerAccounts)
      .values(
        PLATFORM_LEDGER_ACCOUNTS.map((account) => ({
          ...account,
          currency: "NGN",
        })),
      )
      .onConflictDoNothing({ target: schema.ledgerAccounts.code })
      .returning({ code: schema.ledgerAccounts.code });

    return {
      admin,
      platformAccountsSeeded: insertedAccounts.map((row) => row.code),
    };
  } finally {
    await client.end({ timeout: 5 });
  }
}
