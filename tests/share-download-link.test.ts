import { afterEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("API_URL", "https://api.diasporansync.com");
vi.stubEnv("JWT_ACCESS_SECRET", "test-secret");
vi.stubEnv("APP_STORE_URL", "");
vi.stubEnv("SHARE_DOWNLOAD_URL", "https://diasporansync.com/download");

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

describe("app download share links", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("builds the branded download URL with invite attribution", async () => {
    const link = await deepLinkService.createSmartLink({
      type: "app",
      id: "u1",
      inviterId: "u1",
      inviterName: "Kojo",
    });

    expect(link.shareUrl).toContain("https://diasporansync.com/download?");
    expect(link.shareUrl).toContain("token=");
    expect(link.shareUrl).toContain("inviter=Kojo");
    expect(link.shareUrl).not.toContain("/share/app");
  });

  it("keeps backend preview links for profile, event, and post shares", async () => {
    const link = await deepLinkService.createSmartLink({
      type: "profile",
      id: "p1",
      inviterId: "u1",
    });

    expect(link.shareUrl).toMatch(/^https:\/\/api\.diasporansync\.com\/share\/profile\/p1\?token=/);
  });

  it("redirects Android to the Play Store with the invite token", () => {
    const res = makeRes();

    appDownload(
      {
        query: { token: "invite-token" },
        headers: { "user-agent": "Mozilla/5.0 (Linux; Android 14)" },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(302);
    expect(res.redirectUrl).toContain(
      "https://play.google.com/store/apps/details?id=com.simplymark.diasporansync",
    );
    expect(res.redirectUrl).toContain("referrer=token%3Dinvite-token");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("routes iOS to the App Store when APP_STORE_URL is configured", async () => {
    vi.resetModules();
    vi.stubEnv("APP_STORE_URL", "https://apps.apple.com/app/id123");
    vi.stubEnv("JWT_ACCESS_SECRET", "test-secret");
    const configured = await import("../src/modules/deep-links/deep-link.service.js");

    const url = configured.buildStoreUrl("ios", "invite-token");

    expect(url).toContain("https://apps.apple.com/app/id123");
    expect(url).toContain("pt=token-invite-token");
  });

  it("falls back to the Play Store for iOS until an App Store URL is configured", () => {
    const res = makeRes();

    appDownload(
      {
        query: { token: "invite-token" },
        headers: { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)" },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(302);
    expect(res.redirectUrl).toContain("play.google.com/store/apps/details");
  });
});
