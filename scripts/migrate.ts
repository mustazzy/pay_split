import "dotenv/config";
import { runMigrations } from "../lib/db/migrate";

async function main() {
  const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "Missing required environment variable: DATABASE_URL (or DIRECT_DATABASE_URL)",
    );
  }
  await runMigrations(url);
  console.log("Migrations applied successfully");
}

main().catch((error: unknown) => {
  console.error(
    "Migration failed:",
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
