/**
 * Soft-delete helpers for destinations and rules. Hard deletes are blocked by
 * database triggers; callers mark rows with `deleted_at` instead.
 */
export interface SoftDeleteFields {
  deletedAt: Date;
  updatedAt: Date;
}

export function softDeleteFields(now: Date = new Date()): SoftDeleteFields {
  return { deletedAt: now, updatedAt: now };
}

export function isSoftDeleted(row: { deletedAt: Date | null }): boolean {
  return row.deletedAt !== null;
}

export function isActiveRow(row: { deletedAt: Date | null }): boolean {
  return row.deletedAt === null;
}
