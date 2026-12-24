import "dotenv/config";
import { seedDemoCustomer } from "../lib/db/demo-seed";

async function main() {
  const url =
    process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL || "";
  if (!url) {
    throw new Error(
      "Missing required environment variable: DATABASE_URL (or DIRECT_DATABASE_URL)",
    );
  }
  const encryptionKey = process.env.ENCRYPTION_KEY;
  if (!encryptionKey) {
    throw new Error("Missing required environment variable: ENCRYPTION_KEY");
  }

  const result = await seedDemoCustomer(url, {
    email: process.env.DEMO_CUSTOMER_EMAIL ?? "demo@paysplit.test",
    password: process.env.DEMO_CUSTOMER_PASSWORD ?? "DemoPass123!",
    firstName: process.env.DEMO_CUSTOMER_FIRST_NAME ?? "Ada",
    lastName: process.env.DEMO_CUSTOMER_LAST_NAME ?? "Demo",
    phone: process.env.DEMO_CUSTOMER_PHONE ?? "+2348012345678",
    encryptionKey,
  });

  console.log(
    `Demo customer ${result.customer.created ? "created" : "updated"}: ${result.customer.email} (id ${result.customer.userId})`,
  );
  console.log(
    `Added ${result.wallets} wallet(s), ${result.beneficiaries} beneficiary(ies), ${result.rules} split rule(s).`,
  );
}

main().catch((error: unknown) => {
  console.error(
    "Demo seed failed:",
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
