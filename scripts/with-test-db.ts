// Runs a command against TEST_DATABASE_URL, e.g.
//   tsx scripts/with-test-db.ts prisma migrate deploy
// prisma.config.ts prefers DIRECT_URL for migrations, so both DATABASE_URL and
// DIRECT_URL are pointed at the test database for the child process.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { directUrlFor, resolveTestDatabaseUrl } from "./test-db-url.js";

const [command, ...args] = process.argv.slice(2);

if (!command) {
  console.error("Usage: tsx scripts/with-test-db.ts <command> [...args]");
  process.exit(1);
}

if (!process.env.TEST_DATABASE_URL?.trim()) {
  console.error("[test-db] TEST_DATABASE_URL is not set; refusing to run against DATABASE_URL.");
  process.exit(1);
}

let url: string;
try {
  url = resolveTestDatabaseUrl(process.env)!;
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const result = spawnSync(command, args, {
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: url, DIRECT_URL: directUrlFor(url) },
});

process.exit(result.status ?? 1);
