import { afterEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("API_URL", "https://api.diasporansync.com");
vi.stubEnv("JWT_ACCESS_SECRET", "test-secret");
vi.stubEnv("APP_STORE_URL", "");
vi.stubEnv("APPLE_APP_APPLE_ID", "6828555692");
vi.stubEnv(
  "PLAY_STORE_URL",
  "https://play.google.com/store/apps/details?id=com.simplymark.diasporansync",
);
// Legacy env value: invite links must ignore this backend redirect now.
vi.stubEnv("SHARE_DOWNLOAD_URL", "https://api.diasporansync.com/share/app");

vi.mock("../src/config/index.js", () => ({ prisma: {} }));

const deepLinkService = await import("../src/modules/deep-links/deep-link.service.js");
const { appDownload } = await import("../src/modules/share/share.routes.js");

function makeRes() {
  const res = {
    headers: {} as Record<string, string>,
    statusCode: 0,
    redirectUrl: "",
    setHeader(key: string, value: string) {
      res.headers[key.toLowerCase()] = value;
      return res;
    },
    redirect(code: number, url: string) {
      res.statusCode = code;
      res.redirectUrl = url;
      return res;
    },
  };
  return res;
}

describe("app invite store links", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("returns a direct Play Store invite link for Android callers", async () => {
    const link = await deepLinkService.createSmartLink({
      type: "app",
      id: "u1",
      inviterId: "u1",
      inviterName: "Kojo",
      platform: "android",
    });

    expect(link.shareUrl).toBe(link.storeUrl);
    expect(link.shareUrl).toContain(
      "https://play.google.com/store/apps/details?id=com.simplymark.diasporansync",
    );
    expect(link.shareUrl).toContain("referrer=token%3D");
    expect(link.shareUrl).not.toContain("/share/app");
    expect(link.shareUrl).not.toContain("/download");
  });

  it("returns a direct App Store invite link for iOS callers", async () => {
    const link = await deepLinkService.createSmartLink({
      type: "app",
      id: "u1",
      inviterId: "u1",
      inviterName: "Kojo",
      platform: "ios",
    });

    expect(link.shareUrl).toContain("https://apps.apple.com/app/id6828555692");
    expect(link.shareUrl).toContain("pt=token-");
    expect(link.shareUrl).not.toContain("play.google.com");
    expect(link.shareUrl).not.toContain("/share/app");
    expect(link.appStoreUrl).toBe("https://apps.apple.com/app/id6828555692");
  });

  it("keeps backend preview links for profile, event, and post shares", async () => {
    const link = await deepLinkService.createSmartLink({
      type: "profile",
      id: "p1",
      inviterId: "u1",
    });

    expect(link.shareUrl).toMatch(/^https:\/\/api\.diasporansync\.com\/share\/profile\/p1\?token=/);
  });

  it("still lets legacy /download links redirect to the matching store", () => {
    const androidRes = makeRes();
    appDownload(
      {
        query: { token: "invite-token" },
        headers: { "user-agent": "Mozilla/5.0 (Linux; Android 14)" },
      } as never,
      androidRes as never,
    );

    expect(androidRes.statusCode).toBe(302);
    expect(androidRes.redirectUrl).toContain(
      "https://play.google.com/store/apps/details?id=com.simplymark.diasporansync",
    );
    expect(androidRes.redirectUrl).toContain("referrer=token%3Dinvite-token");
    expect(androidRes.headers["cache-control"]).toBe("no-store");

    const iosRes = makeRes();
    appDownload(
      {
        query: { token: "invite-token" },
        headers: { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)" },
      } as never,
      iosRes as never,
    );

    expect(iosRes.statusCode).toBe(302);
    expect(iosRes.redirectUrl).toContain("https://apps.apple.com/app/id6828555692");
    expect(iosRes.redirectUrl).toContain("pt=token-invite-token");
  });

  it("routes iOS to the configured App Store URL when APP_STORE_URL is set", async () => {
    vi.resetModules();
    vi.stubEnv("APP_STORE_URL", "https://apps.apple.com/app/id123");
    vi.stubEnv("JWT_ACCESS_SECRET", "test-secret");
    const configured = await import("../src/modules/deep-links/deep-link.service.js");

    const url = configured.buildStoreUrl("ios", "invite-token");

    expect(url).toContain("https://apps.apple.com/app/id123");
    expect(url).toContain("pt=token-invite-token");
  });

  it("ignores a legacy Play Store search URL and uses the app listing", async () => {
    vi.resetModules();
    vi.stubEnv("PLAY_STORE_URL", "https://play.google.com/store/search?q=Diasporan+sync&c=apps");
    vi.stubEnv("JWT_ACCESS_SECRET", "test-secret");
    const configured = await import("../src/modules/deep-links/deep-link.service.js");

    const link = await configured.createSmartLink({
      type: "app",
      id: "u1",
      inviterId: "u1",
      platform: "android",
    });

    expect(link.shareUrl).toContain(
      "https://play.google.com/store/apps/details?id=com.simplymark.diasporansync",
    );
    expect(link.shareUrl).not.toContain("/store/search");
  });
});
