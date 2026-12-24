import "server-only";
import type { Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { redactForLog } from "./masking";

type AuditActorType = (typeof schema.actorTypeEnum.enumValues)[number];

export type AuditExecutor = Pick<Database, "insert">;

export interface AuditLogInput {
  actorType: AuditActorType;
  actorId?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown> | null;
  ip?: string | null;
  userAgent?: string | null;
}

/**
 * Append a sanitized entry to `audit_logs`. Sensitive metadata is masked or
 * redacted recursively so raw BVN/NIN, account numbers, encrypted payloads,
 * tokens and passwords can never be persisted in the audit trail.
 */
export async function writeAuditLog(
  executor: AuditExecutor,
  input: AuditLogInput,
): Promise<void> {
  const metadata =
    input.metadata === undefined || input.metadata === null
      ? null
      : (redactForLog(input.metadata) as Record<string, unknown>);

  await executor.insert(schema.auditLogs).values({
    actorType: input.actorType,
    actorId: input.actorId ?? null,
    action: input.action,
    entityType: input.entityType ?? null,
    entityId: input.entityId ?? null,
    metadata,
    ip: input.ip ?? null,
    userAgent: input.userAgent ?? null,
  });
}

/**
 * Alias for sensitive-action audit entries. Same sanitized writer; use it at
 * call sites that record identity, beneficiary, payment or admin actions.
 */
export const auditSensitiveAction = writeAuditLog;
