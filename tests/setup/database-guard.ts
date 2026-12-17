// Runs before every test file (vitest `setupFiles`), so it takes effect before
// src/config/prisma.ts and src/config/session.ts read DATABASE_URL. dotenv
// never overrides variables that are already set, so the URL chosen here wins.
import "dotenv/config";
import { resolveTestDatabaseUrl } from "../../scripts/test-db-url.js";

const url = resolveTestDatabaseUrl(process.env);

if (url) {
  process.env.DATABASE_URL = url;
  delete process.env.DIRECT_URL;
}
