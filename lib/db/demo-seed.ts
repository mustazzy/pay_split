import { createCipheriv, randomBytes, randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { z } from "zod";
import * as schema from "./schema";

const BENEFICIARY_ACCOUNT_CONTEXT = "beneficiary_account_number:v1";

export const demoSeedSchema = z.object({
  email: z.email(),
  password: z.string().min(8),
  firstName: z.string().trim().min(1),
  lastName: z.string().trim().min(1),
  phone: z.string().trim().min(1),
  encryptionKey: z.string().min(32),
});

export type DemoSeedInput = z.infer<typeof demoSeedSchema>;

export interface DemoSeedResult {
  customer: { userId: string; email: string; created: boolean };
  wallets: number;
  beneficiaries: number;
  rules: number;
}

const DEMO_WALLETS = [
  {
    name: "Emergency fund",
    category: "emergency" as const,
    description: "Six months of calm in one place.",
    targetAmountMinor: 50_000_000,
    rule: { name: "Emergency rule", method: "fixed" as const, value: 5_000_000, priority: 1 },
  },
  {
    name: "Rent savings",
    category: "rent" as const,
    description: "Next year's rent, handled.",
    targetAmountMinor: 120_000_000,
    rule: { name: "Rent rule", method: "percentage" as const, value: 2_000, priority: 2 },
  },
  {
    name: "Travel fund",
    category: "travel" as const,
    description: "Flights and the good kind of detour.",
    targetAmountMinor: 30_000_000,
    rule: { name: "Travel rule", method: "percentage" as const, value: 1_000, priority: 4 },
  },
];

const DEMO_BENEFICIARIES = [
  {
    name: "Mum",
    category: "family" as const,
    bankCode: "058",
    bankName: "Guaranty Trust Bank",
    accountNumber: "0123456789",
    accountName: "ADA OBI",
    rule: { name: "Mum support", method: "percentage" as const, value: 1_500, priority: 3 },
  },
  {
    name: "Landlord",
    category: "rent" as const,
    bankCode: "035",
    bankName: "Wema Bank",
    accountNumber: "0012345678",
    accountName: "JOHN DOE",
    rule: { name: "Landlord rent", method: "fixed" as const, value: 7_500_000, priority: 5 },
  },
];

function maskAccountNumber(value: string): string {
  return `••••••${value.slice(-4)}`;
}

function encryptionKeyBuffer(raw: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex");
  const decoded = Buffer.from(raw, "base64");
  if (decoded.length !== 32) {
    throw new Error("Invalid encryption key length");
  }
  return decoded;
}

function encryptSensitive(plaintext: string, key: Buffer, context?: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  if (context) {
    cipher.setAAD(Buffer.from(`paysplit:sensitive:${context}`, "utf8"));
  }
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":");
}

/**
 * Seed a ready-to-demo customer: KYC approved, active salary account, three
 * wallets, two beneficiaries and five active split rules. Safe to re-run.
 */
export async function seedDemoCustomer(
  databaseUrl: string,
  input: DemoSeedInput,
): Promise<DemoSeedResult> {
  const parsed = demoSeedSchema.parse(input);
  const email = parsed.email.trim().toLowerCase();
  const fullName = `${parsed.firstName} ${parsed.lastName}`;
  const passwordHash = await hashPassword(parsed.password);
  const key = encryptionKeyBuffer(parsed.encryptionKey);

  const client = postgres(databaseUrl, {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });

  try {
    const db = drizzle(client, { schema });
    const now = new Date();
    const result = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, email))
        .limit(1);

      let userId: string;
      let created: boolean;

      if (existing) {
        userId = existing.id;
        created = false;
        await tx
          .update(schema.users)
          .set({
            firstName: parsed.firstName,
            lastName: parsed.lastName,
            name: fullName,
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
          role: "customer",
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

      await tx
        .insert(schema.userProfiles)
        .values({
          userId,
          countryCode: "NG",
          phone: parsed.phone,
          phoneE164: parsed.phone,
          expectedSalaryDay: 25,
          kycStatus: "approved",
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: schema.userProfiles.userId,
          set: {
            countryCode: "NG",
            phone: parsed.phone,
            phoneE164: parsed.phone,
            expectedSalaryDay: 25,
            kycStatus: "approved",
            updatedAt: now,
          },
        });

      const [existingVerification] = await tx
        .select()
        .from(schema.kycVerifications)
        .where(
          and(
            eq(schema.kycVerifications.userId, userId),
            eq(schema.kycVerifications.status, "approved"),
          ),
        )
        .limit(1);
      if (!existingVerification) {
        await tx.insert(schema.kycVerifications).values({
          userId,
          provider: "demo",
          providerReference: `demo-kyc-${userId}`,
          idType: "bvn",
          idLast4: "6789",
          encryptedIdentifier: encryptSensitive("70123456789", key),
          status: "approved",
          livenessStatus: "passed",
          submittedAt: now,
          approvedAt: now,
          createdAt: now,
          updatedAt: now,
        });
      }

      await tx
        .insert(schema.salaryAccounts)
        .values({
          userId,
          provider: "hepaid",
          providerAccountId: `demo-va-${userId}`,
          providerReference: `demo_salary_${userId}`,
          currency: "NGN",
          bankCode: "035",
          bankName: "Wema Bank",
          accountNumber: "0123456789",
          accountName: fullName,
          status: "active",
          provisionedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: schema.salaryAccounts.userId,
          set: {
            status: "active",
            bankCode: "035",
            bankName: "Wema Bank",
            accountNumber: "0123456789",
            accountName: fullName,
            updatedAt: now,
          },
        });

      let wallets = 0;
      let rules = 0;
      for (const definition of DEMO_WALLETS) {
        const [existingWallet] = await tx
          .select()
          .from(schema.wallets)
          .where(
            and(
              eq(schema.wallets.userId, userId),
              eq(schema.wallets.name, definition.name),
              isNull(schema.wallets.deletedAt),
            ),
          )
          .limit(1);
        let walletId: string;
        if (existingWallet) {
          walletId = existingWallet.id;
        } else {
          const [inserted] = await tx
            .insert(schema.wallets)
            .values({
              userId,
              name: definition.name,
              category: definition.category,
              targetAmountMinor: definition.targetAmountMinor,
              description: definition.description,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          walletId = inserted.id;
          wallets += 1;
        }

        const [existingRule] = await tx
          .select()
          .from(schema.splitRules)
          .where(
            and(
              eq(schema.splitRules.walletId, walletId),
              isNull(schema.splitRules.deletedAt),
            ),
          )
          .limit(1);
        if (!existingRule) {
          await tx.insert(schema.splitRules).values({
            userId,
            name: definition.rule.name,
            destinationType: "wallet",
            walletId,
            method: definition.rule.method,
            value: definition.rule.value,
            priority: definition.rule.priority,
            status: "active",
            activatedAt: now,
            createdAt: now,
            updatedAt: now,
          });
          rules += 1;
        }
      }

      let beneficiaries = 0;
      for (const definition of DEMO_BENEFICIARIES) {
        const [existingBeneficiary] = await tx
          .select()
          .from(schema.beneficiaries)
          .where(
            and(
              eq(schema.beneficiaries.userId, userId),
              eq(schema.beneficiaries.name, definition.name),
              isNull(schema.beneficiaries.deletedAt),
            ),
          )
          .limit(1);
        let beneficiaryId: string;
        if (existingBeneficiary) {
          beneficiaryId = existingBeneficiary.id;
        } else {
          const [inserted] = await tx
            .insert(schema.beneficiaries)
            .values({
              userId,
              name: definition.name,
              category: definition.category,
              bankCode: definition.bankCode,
              bankName: definition.bankName,
              accountNumberMasked: maskAccountNumber(definition.accountNumber),
              accountNumberEncrypted: encryptSensitive(
                definition.accountNumber,
                key,
                BENEFICIARY_ACCOUNT_CONTEXT,
              ),
              accountName: definition.accountName,
              resolvedAt: now,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          beneficiaryId = inserted.id;
          beneficiaries += 1;
        }

        const [existingRule] = await tx
          .select()
          .from(schema.splitRules)
          .where(
            and(
              eq(schema.splitRules.beneficiaryId, beneficiaryId),
              isNull(schema.splitRules.deletedAt),
            ),
          )
          .limit(1);
        if (!existingRule) {
          await tx.insert(schema.splitRules).values({
            userId,
            name: definition.rule.name,
            destinationType: "beneficiary",
            beneficiaryId,
            method: definition.rule.method,
            value: definition.rule.value,
            priority: definition.rule.priority,
            status: "active",
            activatedAt: now,
            createdAt: now,
            updatedAt: now,
          });
          rules += 1;
        }
      }

      return { userId, created, wallets, beneficiaries, rules };
    });

    return {
      customer: { userId: result.userId, email, created: result.created },
      wallets: result.wallets,
      beneficiaries: result.beneficiaries,
      rules: result.rules,
    };
  } finally {
    await client.end({ timeout: 5 });
  }
}
