import "server-only";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import { env } from "@/lib/env";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

type DbGlobal = typeof globalThis & {
  __paysplitSql?: Sql;
  __paysplitDb?: Database;
};

const globalForDb = globalThis as DbGlobal;

/**
 * Lazily create the app's shared Drizzle client (postgres.js with
 * `prepare: false` for Supabase's transaction pooler). Cached on globalThis
 * so Next.js dev hot-reload does not open a new pool per reload.
 */
export function getDb(): Database {
  if (!globalForDb.__paysplitDb) {
    const sql = postgres(env.DATABASE_URL, {
      prepare: false,
      max: 2,
      idle_timeout: 10,
      connect_timeout: 10,
      onnotice: () => {},
    });
    globalForDb.__paysplitSql = sql;
    globalForDb.__paysplitDb = drizzle(sql, { schema });
  }
  return globalForDb.__paysplitDb;
}

export async function closeDb(): Promise<void> {
  if (globalForDb.__paysplitSql) {
    await globalForDb.__paysplitSql.end({ timeout: 5 });
    globalForDb.__paysplitSql = undefined;
    globalForDb.__paysplitDb = undefined;
  }
}
