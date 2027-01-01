import { describe, expect, it } from "vitest";
import {
  assertSafeRemoteUrl,
  extractLinks,
  isBlockedHostname,
  isPrivateAddress,
  parseHtmlMetadata,
} from "../src/helpers/link-preview.js";

describe("extractLinks", () => {
  it("extracts deduplicated http(s) links and strips trailing punctuation", () => {
    const text =
      "Read (https://example.com/a?x=1), and https://example.com/a?x=1#frag. Not ftp://x";
    expect(extractLinks(text)).toEqual(["https://example.com/a?x=1"]);
  });

  it("handles empty input", () => {
    expect(extractLinks(null)).toEqual([]);
    expect(extractLinks("no links here")).toEqual([]);
  });
});

describe("SSRF guards", () => {
  it("blocks private IPv4 and IPv6 addresses", () => {
    for (const ip of [
      "127.0.0.1",
      "10.0.0.5",
      "172.16.1.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "224.0.0.1",
      "::1",
      "fc00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
  });

  it("blocks local and metadata hostnames", () => {
    expect(isBlockedHostname("localhost")).toBe(true);
    expect(isBlockedHostname("metadata.google.internal")).toBe(true);
    expect(isBlockedHostname("foo.local")).toBe(true);
    expect(isBlockedHostname("example.com")).toBe(false);
  });

  it("rejects unsafe URLs before fetching", async () => {
    await expect(assertSafeRemoteUrl("file:///etc/passwd")).rejects.toThrow("UNSUPPORTED_PROTOCOL");
    await expect(assertSafeRemoteUrl("http://localhost/x")).rejects.toThrow("BLOCKED_HOST");
    await expect(assertSafeRemoteUrl("http://127.0.0.1/x")).rejects.toThrow("PRIVATE_ADDRESS");
    await expect(assertSafeRemoteUrl("http://169.254.169.254/latest/meta-data")).rejects.toThrow(
      "PRIVATE_ADDRESS",
    );
    await expect(assertSafeRemoteUrl("http://user:pass@example.com")).rejects.toThrow(
      "URL_CREDENTIALS_NOT_ALLOWED",
    );
    await expect(assertSafeRemoteUrl("not a url")).rejects.toThrow("INVALID_URL");
  });

  it("accepts a public literal URL", async () => {
    const url = await assertSafeRemoteUrl("https://93.184.216.34/article");
    expect(url.hostname).toBe("93.184.216.34");
  });
});

describe("parseHtmlMetadata", () => {
  it("reads Open Graph metadata, decodes entities, and resolves images", () => {
    const html = `
      <html><head>
        <title>Fallback title</title>
        <meta property="og:title" content="A &amp; B">
        <meta name="description" content="Short &lt;summary&gt;">
        <meta property="og:image" content="/images/cover.jpg">
        <meta property="og:site_name" content="Example">
      </head></html>`;
    expect(parseHtmlMetadata(html, "https://example.com/posts/1")).toEqual({
      title: "A & B",
      description: "Short <summary>",
      image: "https://example.com/images/cover.jpg",
      siteName: "Example",
    });
  });

  it("falls back to the title tag and ignores unsafe image schemes", () => {
    const meta = parseHtmlMetadata(
      '<title>Hello</title><meta property="og:image" content="javascript:alert(1)">',
      "https://example.com",
    );
    expect(meta.title).toBe("Hello");
    expect(meta.image).toBeNull();
  });
});
