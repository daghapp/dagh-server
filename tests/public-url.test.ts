import { afterEach, describe, expect, it, vi } from "vitest";
import { canonicalizePublicUrl } from "../src/config/public-url.js";
import { getAppleSignInConfig } from "../src/config/apple.js";

describe("canonicalizePublicUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the production origin when no value is configured", () => {
    expect(canonicalizePublicUrl(undefined, "/auth/google/callback")).toBe(
      "https://api.diasporansync.com/auth/google/callback",
    );
  });

  it("rewrites legacy Render callback hosts to the canonical host", () => {
    expect(
      canonicalizePublicUrl(
        "https://dagh-server-fo64.onrender.com/auth/google/callback",
        "/auth/google/callback",
      ),
    ).toBe("https://api.diasporansync.com/auth/google/callback");
  });

  it("preserves non-Render callback hosts", () => {
    expect(
      canonicalizePublicUrl("https://staging.example.test/auth/google/callback", "/ignored"),
    ).toBe("https://staging.example.test/auth/google/callback");
  });
});

describe("Apple callback canonicalization", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rewrites a stale Render callback to the canonical host", () => {
    vi.stubEnv("APPLE_CLIENT_ID", "com.example.service.signin");
    vi.stubEnv("APPLE_TEAM_ID", "TEAMID1234");
    vi.stubEnv("APPLE_KEY_ID", "KEYID12345");
    vi.stubEnv("APPLE_PRIVATE_KEY", "inline-key");
    vi.stubEnv("APPLE_CALLBACK_URL", "https://dagh-server-fo64.onrender.com/auth/apple/callback");

    expect(getAppleSignInConfig()?.callbackURL).toBe(
      "https://api.diasporansync.com/auth/apple/callback",
    );
  });
});
