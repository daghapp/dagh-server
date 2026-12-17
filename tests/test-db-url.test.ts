import { describe, expect, it } from "vitest";
import { directUrlFor, resolveTestDatabaseUrl } from "../scripts/test-db-url.js";

const LOCAL = "postgresql://localhost:5432/dagh_ci";
const PROD = "postgresql://ep-prod-123-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require";
const PROD_DIRECT = "postgresql://ep-prod-123.us-east-2.aws.neon.tech/neondb?sslmode=require";
const TEST = "postgresql://ep-test-456-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require";

describe("resolveTestDatabaseUrl", () => {
  it("returns undefined when no database is configured", () => {
    expect(resolveTestDatabaseUrl({})).toBeUndefined();
  });

  it("allows a local DATABASE_URL without TEST_DATABASE_URL", () => {
    expect(resolveTestDatabaseUrl({ DATABASE_URL: LOCAL })).toBe(LOCAL);
  });

  it("refuses a remote DATABASE_URL without TEST_DATABASE_URL", () => {
    expect(() => resolveTestDatabaseUrl({ DATABASE_URL: PROD })).toThrow(/Refusing to run tests/);
  });

  it("prefers TEST_DATABASE_URL over DATABASE_URL", () => {
    expect(resolveTestDatabaseUrl({ DATABASE_URL: PROD, TEST_DATABASE_URL: TEST })).toBe(TEST);
  });

  it("refuses a TEST_DATABASE_URL that is the DATABASE_URL database, pooled or direct", () => {
    expect(() =>
      resolveTestDatabaseUrl({ DATABASE_URL: PROD, TEST_DATABASE_URL: PROD_DIRECT }),
    ).toThrow(/same database as DATABASE_URL/);
  });

  it("refuses a URL matching STAGING_DATABASE_URL or PROD_DATABASE_URL", () => {
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: TEST, STAGING_DATABASE_URL: TEST }),
    ).toThrow(/STAGING_DATABASE_URL/);
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: PROD, PROD_DATABASE_URL: PROD_DIRECT }),
    ).toThrow(/PROD_DATABASE_URL/);
  });

  it("rejects malformed URLs", () => {
    expect(() => resolveTestDatabaseUrl({ TEST_DATABASE_URL: "not a url" })).toThrow(
      /not a valid connection URL/,
    );
  });
});

describe("directUrlFor", () => {
  it("strips Neon's pooler suffix", () => {
    expect(directUrlFor(PROD)).toBe(PROD_DIRECT);
  });
});
