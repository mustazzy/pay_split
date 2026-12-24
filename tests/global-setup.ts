import fs from "node:fs/promises";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { runMigrations } from "../lib/db/migrate";
import { TEST_DATABASE_URL, TEST_DB_PORT } from "./constants";

const dataDir = path.join("/tmp/opencode", "paysplit-test-pg");

export default async function setup() {
  await fs.rm(dataDir, { recursive: true, force: true });
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    port: TEST_DB_PORT,
    user: "postgres",
    password: "postgres",
    persistent: true,
    onLog: () => {},
    onError: () => {},
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("paysplit_test");
  await runMigrations(TEST_DATABASE_URL);

  return async () => {
    await pg.stop();
    await fs.rm(dataDir, { recursive: true, force: true });
  };
}
