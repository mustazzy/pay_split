import "dotenv/config";
import { seedDatabase } from "../lib/db/seed";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

async function main() {
  const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "Missing required environment variable: DATABASE_URL (or DIRECT_DATABASE_URL)",
    );
  }

  const result = await seedDatabase(url, {
    email: required("ADMIN_SEED_EMAIL"),
    password: required("ADMIN_SEED_PASSWORD"),
    firstName: required("ADMIN_SEED_FIRST_NAME"),
    lastName: required("ADMIN_SEED_LAST_NAME"),
    phone: required("ADMIN_SEED_PHONE"),
  });

  console.log(
    `Admin user ${result.admin.created ? "created" : "updated"}: ${result.admin.email} (id ${result.admin.userId})`,
  );
  console.log(
    `Platform ledger accounts seeded: ${
      result.platformAccountsSeeded.length > 0
        ? result.platformAccountsSeeded.join(", ")
        : "(already present)"
    }`,
  );
}

main().catch((error: unknown) => {
  console.error("Seed failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
