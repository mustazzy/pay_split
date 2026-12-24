import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import {
  decryptIdentifier,
  decryptSensitive,
  encryptIdentifier,
  encryptSensitive,
} from "@/lib/crypto/encryption";
import {
  normalizeAccountNumber,
  protectBeneficiaryAccountNumber,
  revealBeneficiaryAccountNumber,
  toBeneficiaryView,
} from "@/lib/beneficiaries/protection";
import { auditSensitiveAction, writeAuditLog } from "@/lib/security/audit";
import {
  logDebug,
  logError,
  logInfo,
  logWarn,
} from "@/lib/security/logger";
import {
  isSensitiveKey,
  maskAccountNumber,
  maskSensitiveText,
  redactForLog,
} from "@/lib/security/masking";
import { sendMail } from "@/lib/mailer";
import * as schema from "@/lib/db/schema";
import { createTestDb } from "./helpers/db";
import { captureMail, restoreMailSender } from "./helpers/mail";

const { db, client } = createTestDb();

const BVN = "22222222222";
const NIN = "70123456789";
const ACCOUNT = "0123456789";

beforeEach(async () => {
  await db.delete(schema.auditLogs);
});

afterEach(() => {
  restoreMailSender();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await db.delete(schema.auditLogs);
  await client.end({ timeout: 5 });
});

describe("sensitive value encryption", () => {
  it("encrypts BVN/NIN and beneficiary account numbers with AES-256-GCM", () => {
    for (const value of [BVN, NIN, ACCOUNT]) {
      const encrypted = encryptSensitive(value, "beneficiary_account_number:v1");
      expect(encrypted).not.toContain(value);
      expect(encrypted.split(":")).toHaveLength(3);
      expect(
        decryptSensitive(encrypted, "beneficiary_account_number:v1"),
      ).toBe(value);
    }
  });

  it("uses a fresh IV for every encryption", () => {
    const first = encryptSensitive(BVN, "kyc_identifier");
    const second = encryptSensitive(BVN, "kyc_identifier");
    expect(first).not.toBe(second);
    expect(decryptSensitive(first, "kyc_identifier")).toBe(BVN);
    expect(decryptSensitive(second, "kyc_identifier")).toBe(BVN);
  });

  it("binds ciphertext to its context so values cannot be swapped across fields", () => {
    const encrypted = encryptSensitive(BVN, "kyc_identifier");
    expect(() =>
      decryptSensitive(encrypted, "beneficiary_account_number:v1"),
    ).toThrow("Unable to decrypt payload");
    expect(() => decryptSensitive(encrypted)).toThrow(
      "Unable to decrypt payload",
    );
  });

  it("rejects tampered payloads with a generic error that leaks nothing", () => {
    const encrypted = encryptSensitive(BVN);
    const [iv, tag, ciphertext] = encrypted.split(":");
    const tamperedTag = `${tag[0] === "A" ? "B" : "A"}${tag.slice(1)}`;
    expect(() =>
      decryptSensitive(`${iv}:${tamperedTag}:${ciphertext}`),
    ).toThrow("Unable to decrypt payload");
    expect(() => decryptSensitive("not-a-valid-payload")).toThrow(
      "Invalid encrypted payload",
    );
    expect(() => decryptSensitive(`${iv}:${tag}`)).toThrow(
      "Invalid encrypted payload",
    );
  });

  it("refuses to encrypt an empty value or use an empty context", () => {
    expect(() => encryptSensitive("")).toThrow("Cannot encrypt an empty value");
    expect(() => encryptSensitive(BVN, "")).toThrow(
      "Encryption context must be a non-empty string",
    );
  });

  it("keeps the identifier aliases backwards compatible", () => {
    const encrypted = encryptIdentifier(BVN);
    expect(decryptIdentifier(encrypted)).toBe(BVN);
  });
});

describe("beneficiary account number protection", () => {
  it("normalises and masks account numbers, revealing only the last four", () => {
    expect(normalizeAccountNumber("012 345 6789")).toBe(ACCOUNT);
    expect(normalizeAccountNumber("012-345-6789")).toBe(ACCOUNT);
    expect(maskAccountNumber(ACCOUNT)).toBe("••••••6789");
    expect(maskAccountNumber("12345678901")).toBe("•••••••8901");
    expect(maskAccountNumber("1234")).toBe("••••");
    expect(maskAccountNumber(null)).toBe("••••");
  });

  it("rejects invalid account numbers without echoing the input", () => {
    for (const invalid of ["123", "abcdefghij", "01234567890"]) {
      try {
        normalizeAccountNumber(invalid);
        throw new Error("expected rejection");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        expect(message).toBe("Enter a valid 10-digit account number.");
        expect(message).not.toContain(invalid);
      }
    }
  });

  it("stores only ciphertext and masked values in the beneficiaries table", async () => {
    const userId = randomUUID();
    await db.insert(schema.users).values({
      id: userId,
      email: `beneficiary-${userId}@example.test`,
      firstName: "Ada",
      lastName: "Lovelace",
      name: "Ada Lovelace",
    });
    try {
      const protectedAccount = protectBeneficiaryAccountNumber(ACCOUNT);
      expect(protectedAccount.accountNumberMasked).toBe("••••••6789");
      expect(protectedAccount.accountNumberEncrypted).not.toContain(ACCOUNT);

      const [row] = await db
        .insert(schema.beneficiaries)
        .values({
          userId,
          name: "Landlord",
          category: "rent",
          bankCode: "058",
          bankName: "Guaranty Trust Bank",
          accountName: "Ada Lovelace",
          narration: "Monthly rent",
          ...protectedAccount,
        })
        .returning();

      const storedRows = await db
        .select()
        .from(schema.beneficiaries)
        .where(eq(schema.beneficiaries.id, row.id));
      expect(JSON.stringify(storedRows)).not.toContain(ACCOUNT);
      expect(storedRows[0].accountNumberMasked).toBe("••••••6789");
      expect(
        revealBeneficiaryAccountNumber(storedRows[0].accountNumberEncrypted),
      ).toBe(ACCOUNT);

      // Simulated API response uses the safe view.
      const view = toBeneficiaryView(row);
      const serialized = JSON.stringify(view);
      expect(view.accountNumberMasked).toBe("••••••6789");
      expect(serialized).not.toContain(ACCOUNT);
      expect(serialized).not.toContain("accountNumberEncrypted");
      expect(serialized).not.toContain(row.accountNumberEncrypted);
      expect(serialized).not.toContain('"accountNumber"');
      expect(serialized).not.toContain("accountNumberEncrypted");
    } finally {
      await db.execute(
        sql`ALTER TABLE "beneficiaries" DISABLE TRIGGER "beneficiaries_no_hard_delete"`,
      );
      try {
        await db
          .delete(schema.beneficiaries)
          .where(eq(schema.beneficiaries.userId, userId));
        await db.delete(schema.users).where(eq(schema.users.id, userId));
      } finally {
        await db.execute(
          sql`ALTER TABLE "beneficiaries" ENABLE TRIGGER "beneficiaries_no_hard_delete"`,
        );
      }
    }
  });

  it("fails safely when the encrypted account number is tampered with", () => {
    const { accountNumberEncrypted } = protectBeneficiaryAccountNumber(ACCOUNT);
    expect(() =>
      revealBeneficiaryAccountNumber(`${accountNumberEncrypted}x`),
    ).toThrow("Unable to read the saved beneficiary account number.");
  });
});

describe("sensitive text masking and log redaction", () => {
  it("masks account numbers, BVN/NIN, emails, phones and key-value secrets", () => {
    const text = [
      "BVN 22222222222",
      "account 0123456789",
      "email ada.lovelace@example.com",
      "phone +2348012345678",
      "accountNumber=0123456789",
      "Bearer abc.def-123",
      "https://app.paysplit.test/reset-password/AbC123?token=abc123",
    ].join(" | ");
    const masked = maskSensitiveText(text);
    for (const secret of [
      BVN,
      ACCOUNT,
      "ada.lovelace@example.com",
      "+2348012345678",
      "abc.def-123",
    ]) {
      expect(masked).not.toContain(secret);
    }
    expect(masked).toContain("••••••2222");
    expect(masked).toContain("••••••6789");
    expect(masked).toContain("ad••••••••••@example.com");
    expect(masked).toContain("+234 80••••••78");
    expect(masked).toContain("[REDACTED]");
    expect(masked).toContain(
      "https://app.paysplit.test/reset-password/AbC123?token=abc123",
    );
  });

  it("recursively redacts sensitive object fields and Error details", () => {
    const redacted = redactForLog({
      accountNumber: ACCOUNT,
      bvn: BVN,
      nested: { nin: NIN, password: "Password123!", safe: "ok" },
      encryptedIdentifier: "iv:tag:ciphertext",
      message: `Failed for ${BVN}`,
      error: new Error(`account ${ACCOUNT} failed`),
    }) as Record<string, unknown>;

    const serialized = JSON.stringify(redacted);
    for (const secret of [
      ACCOUNT,
      BVN,
      NIN,
      "Password123!",
      "iv:tag:ciphertext",
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(redacted.accountNumber).toBe("••••••6789");
    expect(redacted.bvn).toBe("•••••••2222");
    expect(redacted.encryptedIdentifier).toBe("[REDACTED]");
    expect((redacted.nested as Record<string, unknown>).nin).toBe(
      "•••••••6789",
    );
    expect((redacted.nested as Record<string, unknown>).password).toBe(
      "[REDACTED]",
    );
    expect(redacted.message).toContain("••••••2222");
    expect(JSON.stringify(redacted.error)).toContain("••••••6789");
    expect(isSensitiveKey("accountNumberEncrypted")).toBe(true);
    expect(isSensitiveKey("countryCode")).toBe(false);
  });

  it("handles cycles and unusual values without throwing or leaking", () => {
    const cyclic: Record<string, unknown> = { safe: "ok" };
    cyclic.self = cyclic;
    const redacted = redactForLog({
      cyclic,
      big: BigInt(10),
      fn: () => "secret",
      date: new Date("2026-01-02T03:04:05.000Z"),
      map: new Map([["token", "secret-token"]]),
      set: new Set([BVN]),
    });
    const serialized = JSON.stringify(redacted);
    expect(serialized).not.toContain(BVN);
    expect(serialized).not.toContain("secret-token");
    expect(serialized).toContain("[CIRCULAR]");
    expect(serialized).toContain("2026-01-02T03:04:05.000Z");
  });

  it("writes sanitized output through the logger helpers", () => {
    const methods = ["debug", "info", "warn", "error"] as const;
    const spies = methods.map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    const error = new Error(`failed for BVN ${BVN} account ${ACCOUNT}`);
    logDebug(`debug ${BVN}`);
    logInfo("info", { accountNumber: ACCOUNT, token: "secret-token" });
    logWarn(`warning ${NIN}`);
    logError(error, { email: "ada.lovelace@example.com" });

    for (const spy of spies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
    const logged = spies
      .flatMap((spy) =>
        spy.mock.calls.map((args) =>
          args
            .map((value) =>
              typeof value === "string" ? value : JSON.stringify(value),
            )
            .join(" "),
        ),
      )
      .join("\n");
    for (const secret of [
      BVN,
      NIN,
      ACCOUNT,
      "secret-token",
      "ada.lovelace@example.com",
    ]) {
      expect(logged).not.toContain(secret);
    }
    expect(logged).toContain("••••••2222");
    expect(logged).toContain("••••••6789");
    expect(logged).toContain("[REDACTED]");
  });

  it("masks sensitive values in outgoing email subject, text and HTML while preserving links", async () => {
    const mails = captureMail();
    const link = "https://app.paysplit.test/verify-email?token=AbC123";
    await sendMail({
      to: "ada@example.test",
      subject: `Receipt for account ${ACCOUNT}`,
      text: `Use this link below to choose a new password:\n\n${link}\n\nBVN ${BVN}, account ${ACCOUNT}.`,
      html: `<p>Account ${ACCOUNT}, BVN ${BVN}</p><a href="${link}">Verify</a>`,
    });
    expect(mails).toHaveLength(1);
    const sent = mails[0];
    expect(sent.subject).not.toContain(ACCOUNT);
    expect(sent.text).not.toContain(BVN);
    expect(sent.text).not.toContain(ACCOUNT);
    expect(sent.html).not.toContain(BVN);
    expect(sent.html).not.toContain(ACCOUNT);
    expect(sent.text).toContain(link);
    expect(sent.html).toContain(link);
    expect(sent.subject).toContain("••••••6789");
  });
});

describe("audit log helper", () => {
  it("persists masked metadata only for sensitive actions", async () => {
    const actorId = randomUUID();
    await auditSensitiveAction(db, {
      actorType: "user",
      actorId,
      action: "beneficiary.created",
      entityType: "beneficiary",
      entityId: "beneficiary-1",
      metadata: {
        bvn: BVN,
        accountNumber: ACCOUNT,
        password: "Password123!",
        token: "secret-token",
        encryptedIdentifier: "iv:tag:ciphertext",
        note: `Transferred to ${ACCOUNT}`,
        nested: { nin: NIN },
      },
    });

    const [entry] = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.actorId, actorId));
    expect(entry).toMatchObject({
      actorType: "user",
      actorId,
      action: "beneficiary.created",
      entityType: "beneficiary",
      entityId: "beneficiary-1",
    });
    const metadata = entry.metadata as Record<string, unknown>;
    const serialized = JSON.stringify(metadata);
    for (const secret of [
      BVN,
      ACCOUNT,
      "Password123!",
      "secret-token",
      "iv:tag:ciphertext",
      NIN,
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(metadata.bvn).toBe("•••••••2222");
    expect(metadata.accountNumber).toBe("••••••6789");
    expect(metadata.password).toBe("[REDACTED]");
    expect(metadata.token).toBe("[REDACTED]");
    expect(metadata.encryptedIdentifier).toBe("[REDACTED]");
    expect(metadata.note).toContain("••••••6789");
    expect((metadata.nested as Record<string, unknown>).nin).toBe(
      "•••••••6789",
    );
  });

  it("works inside a database transaction and accepts optional fields", async () => {
    const actorId = randomUUID();
    await db.transaction(async (tx) => {
      await writeAuditLog(tx, {
        actorType: "system",
        action: "security.test",
      });
      await writeAuditLog(tx, {
        actorType: "admin",
        actorId,
        action: "security.test.admin",
        metadata: { safe: "value" },
      });
    });
    const entries = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.action, "security.test.admin"));
    expect(entries).toHaveLength(1);
    expect(entries[0].actorType).toBe("admin");
    expect(entries[0].metadata).toEqual({ safe: "value" });
  });
});
