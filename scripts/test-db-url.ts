// Decides which database the test suite may write to.
//
// The suite creates rows and overwrites global singletons (the PAYMENTS_ENABLED
// setting, the Hubtel gateway config), so it must never reach production or
// staging. Rules:
//   - TEST_DATABASE_URL, when set, is used (e.g. a dedicated Neon `test` branch).
//   - Otherwise DATABASE_URL is used only if it points at a local host, which
//     covers CI's throwaway Postgres container and a local Postgres.
//   - Either way, the URL must not match DATABASE_URL (when TEST_DATABASE_URL
//     is the one in use), STAGING_DATABASE_URL or PROD_DATABASE_URL.

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

type Env = Record<string, string | undefined>;

/** Identifies a database by host and name; Neon's pooled and direct hosts compare equal. */
function databaseIdentity(url: string): string {
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase().replace("-pooler", "");
  return `${host}:${parsed.port || "5432"}${parsed.pathname}`;
}

function parseOrThrow(name: string, url: string): URL {
  try {
    return new URL(url);
  } catch {
    throw new Error(`[test-db] ${name} is not a valid connection URL.`);
  }
}

/**
 * Returns the connection URL the tests should use, or undefined when no
 * database is configured (unit-only runs). Throws when the target is unsafe.
 */
export function resolveTestDatabaseUrl(env: Env): string | undefined {
  const testUrl = env.TEST_DATABASE_URL?.trim();
  const source = testUrl ? "TEST_DATABASE_URL" : "DATABASE_URL";
  const url = testUrl || env.DATABASE_URL?.trim();
  if (!url) return undefined;

  const parsed = parseOrThrow(source, url);

  if (!testUrl && !LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `[test-db] Refusing to run tests against ${parsed.hostname}. ` +
        "DATABASE_URL is not a local database and TEST_DATABASE_URL is not set. " +
        "Set TEST_DATABASE_URL to a dedicated test database (see docs/staging-environment.md).",
    );
  }

  const protectedUrls: Array<[string, string | undefined]> = [
    ["STAGING_DATABASE_URL", env.STAGING_DATABASE_URL],
    ["PROD_DATABASE_URL", env.PROD_DATABASE_URL],
  ];
  if (testUrl) protectedUrls.push(["DATABASE_URL", env.DATABASE_URL]);

  const identity = databaseIdentity(url);
  for (const [name, value] of protectedUrls) {
    if (!value?.trim()) continue;
    parseOrThrow(name, value);
    if (databaseIdentity(value) === identity) {
      throw new Error(
        `[test-db] ${source} points at the same database as ${name}. ` +
          "Tests write and overwrite rows; give them a dedicated database.",
      );
    }
  }

  return url;
}

/** Neon serves migrations over the direct (non-pooled) endpoint. */
export function directUrlFor(url: string): string {
  return url.replace("-pooler", "");
}
