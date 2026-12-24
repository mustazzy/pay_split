import "dotenv/config";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import postgres from "postgres";

const require = createRequire(import.meta.url);

const BIN_PACKAGES: Record<string, Record<string, string>> = {
  linux: {
    x64: "@embedded-postgres/linux-x64",
    arm64: "@embedded-postgres/linux-arm64",
    arm: "@embedded-postgres/linux-arm",
    ia32: "@embedded-postgres/linux-ia32",
    ppc64: "@embedded-postgres/linux-ppc64",
  },
  darwin: {
    x64: "@embedded-postgres/darwin-x64",
    arm64: "@embedded-postgres/darwin-arm64",
  },
  win32: {
    x64: "@embedded-postgres/windows-x64",
  },
};

function resolveBinDir(): string {
  const pkg = BIN_PACKAGES[process.platform]?.[process.arch];
  if (!pkg) {
    throw new Error(
      `Unsupported platform ${process.platform}/${process.arch} for local Postgres`,
    );
  }
  const entry = require.resolve(pkg);
  return path.resolve(path.dirname(entry), "..", "native", "bin");
}

const binDir = resolveBinDir();
const bin = (name: string) =>
  path.join(binDir, process.platform === "win32" ? `${name}.exe` : name);

const databaseUrl = new URL(
  process.env.DATABASE_URL ||
    "postgres://postgres:postgres@127.0.0.1:54329/paysplit",
);
const port = databaseUrl.port || "5432";
const database = decodeURIComponent(
  databaseUrl.pathname.replace(/^\//, ""),
) || "paysplit";
const user = decodeURIComponent(databaseUrl.username || "postgres");
const host = databaseUrl.hostname || "127.0.0.1";
const dataDir = path.resolve(process.cwd(), ".pgdata");
const logFile = path.join(dataDir, "postgres.log");
const pgCtl = bin("pg_ctl");

function run(command: string, args: string[], capture = false) {
  const result = spawnSync(command, args, {
    stdio: capture ? "pipe" : "inherit",
    encoding: "utf-8",
  });
  if (result.error) throw result.error;
  return result;
}

function isInitialised(): boolean {
  return fs.existsSync(path.join(dataDir, "PG_VERSION"));
}

function isRunning(): boolean {
  if (!isInitialised()) return false;
  return run(pgCtl, ["-D", dataDir, "status"], true).status === 0;
}

function initialise() {
  fs.mkdirSync(dataDir, { recursive: true });
  const result = run(bin("initdb"), [
    `--pgdata=${dataDir}`,
    "--auth=trust",
    `--username=${user}`,
    "--encoding=UTF8",
    "--lc-messages=C",
  ]);
  if (result.status !== 0) {
    throw new Error("initdb failed while initialising .pgdata");
  }
}

async function ensureDatabase() {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(database)) {
    throw new Error(`Unsupported database name in DATABASE_URL: ${database}`);
  }
  const adminUrl = new URL(databaseUrl.toString());
  adminUrl.pathname = "/postgres";
  const client = postgres(adminUrl.toString(), {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });
  try {
    const rows = await client<{ datname: string }[]>`
      select datname from pg_database where datname = ${database}
    `;
    if (rows.length === 0) {
      await client.unsafe(`CREATE DATABASE "${database}"`);
    }
  } finally {
    await client.end({ timeout: 5 });
  }
}

async function start() {
  if (!isInitialised()) {
    console.log("Initialising local Postgres data directory (.pgdata)...");
    initialise();
  }
  if (isRunning()) {
    console.log(`Local Postgres is already running on ${host}:${port}`);
  } else {
    const result = run(pgCtl, [
      "-D",
      dataDir,
      "-l",
      logFile,
      "-o",
      `-p ${port} -c listen_addresses=${host}`,
      "-w",
      "start",
    ]);
    if (result.status !== 0) {
      throw new Error(`pg_ctl start failed. See log: ${logFile}`);
    }
    console.log(`Local Postgres started on ${host}:${port}`);
  }
  await ensureDatabase();
  console.log(`Database ready: ${database}`);
}

function stop() {
  if (!isRunning()) {
    console.log("Local Postgres is not running");
    return;
  }
  const result = run(pgCtl, ["-D", dataDir, "-m", "fast", "-w", "stop"]);
  if (result.status !== 0) {
    throw new Error("pg_ctl stop failed");
  }
  console.log("Local Postgres stopped");
}

function status() {
  if (isRunning()) {
    console.log(`Local Postgres is running on ${host}:${port}`);
  } else {
    console.log("Local Postgres is not running");
    process.exitCode = 1;
  }
}

async function main() {
  const command = process.argv[2] ?? "start";
  if (command === "start") await start();
  else if (command === "stop") stop();
  else if (command === "status") status();
  else {
    console.error("Usage: local-db.ts <start|stop|status>");
    process.exit(1);
  }
}

main().catch((error: unknown) => {
  console.error(
    "Local DB error:",
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
