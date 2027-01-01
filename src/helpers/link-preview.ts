import axios, { type AxiosResponse } from "axios";
import dns from "node:dns/promises";
import net from "node:net";

export interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
}

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;

export function extractLinks(text: string | null | undefined): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const links: string[] = [];
  for (const match of String(text).match(URL_PATTERN) ?? []) {
    // Strip punctuation that commonly follows a link in prose.
    const cleaned = match.replace(/[),.;!?\]}]+$/g, "").replace(/^[([]+/g, "");
    let normalized: string;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      parsed.hash = "";
      normalized = parsed.toString();
    } catch {
      continue;
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      links.push(normalized);
    }
  }
  return links;
}

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255))
    return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::" || lower === "::1") return true;
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // unique local fc00::/7
  if (/^fe[89ab]/.test(lower)) return true; // link local fe80::/10
  if (lower.startsWith("ff")) return true; // multicast
  if (lower.startsWith("::ffff:")) {
    const tail = lower.slice("::ffff:".length);
    if (net.isIPv4(tail)) return isPrivateIPv4(tail);
  }
  return false;
}

export function isPrivateAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return isPrivateIPv4(address);
  if (family === 6) return isPrivateIPv6(address);
  return false;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
  "instance-data",
]);

export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal"))
    return true;
  return false;
}

/**
 * Validate a URL for server-side fetching. Blocks non-HTTP schemes, internal
 * hostnames, literal private IPs and hostnames that resolve to private ranges.
 * Exported so callers/tests can exercise the SSRF guard without networking.
 */
export async function assertSafeRemoteUrl(rawUrl: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("INVALID_URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new Error("UNSUPPORTED_PROTOCOL");
  if (url.username || url.password) throw new Error("URL_CREDENTIALS_NOT_ALLOWED");
  const hostname = url.hostname;
  if (isBlockedHostname(hostname)) throw new Error("BLOCKED_HOST");
  const literalFamily = net.isIP(hostname.replace(/^\[|\]$/g, ""));
  if (literalFamily) {
    if (isPrivateAddress(hostname.replace(/^\[|\]$/g, ""))) throw new Error("PRIVATE_ADDRESS");
    return url;
  }
  const resolved = await dns.lookup(hostname, { all: true, verbatim: true });
  if (resolved.length === 0) throw new Error("DNS_LOOKUP_FAILED");
  for (const entry of resolved) {
    if (isPrivateAddress(entry.address)) throw new Error("PRIVATE_ADDRESS");
  }
  return url;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)));
}

function clean(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  const normalized = decodeEntities(value).replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  return normalized.length > max ? `${normalized.slice(0, max - 1).trimEnd()}…` : normalized;
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(tag))) {
    attrs[match[1].toLowerCase()] = match[3] ?? match[4] ?? match[5] ?? "";
  }
  return attrs;
}

export function parseHtmlMetadata(html: string, baseUrl: string): Omit<LinkPreview, "url"> {
  const metas = new Map<string, string>();
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attrs = parseAttributes(tag);
    const key = (attrs.property || attrs.name || attrs.itemprop || "").toLowerCase();
    if (key && attrs.content) metas.set(key, attrs.content);
  }
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? null;
  const rawTitle = metas.get("og:title") ?? metas.get("twitter:title") ?? titleTag;
  const rawDescription =
    metas.get("og:description") ??
    metas.get("twitter:description") ??
    metas.get("description") ??
    null;
  const rawImage =
    metas.get("og:image") ?? metas.get("og:image:url") ?? metas.get("twitter:image") ?? null;
  let image: string | null = null;
  if (rawImage) {
    try {
      const resolved = new URL(rawImage, baseUrl);
      if (resolved.protocol === "http:" || resolved.protocol === "https:")
        image = resolved.toString();
    } catch {
      image = null;
    }
  }
  return {
    title: clean(rawTitle, 200),
    description: clean(rawDescription, 500),
    image,
    siteName: clean(metas.get("og:site_name") ?? null, 100),
  };
}

const MAX_HTML_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;

export async function fetchLinkPreview(
  rawUrl: string,
  opts: { timeoutMs?: number } = {},
): Promise<LinkPreview | null> {
  const timeout = opts.timeoutMs ?? 3500;
  try {
    let current = await assertSafeRemoteUrl(rawUrl);
    let res: AxiosResponse | null = null;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      const response: AxiosResponse = await axios.get(current.toString(), {
        timeout,
        maxRedirects: 0,
        maxContentLength: MAX_HTML_BYTES,
        maxBodyLength: MAX_HTML_BYTES,
        responseType: "text",
        validateStatus: (status) => status >= 200 && status < 400,
        headers: {
          "User-Agent": "DiasporaSyncLinkPreview/1.0 (+https://diasporansync.com)",
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
        },
      });
      res = response;
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers?.location;
        if (!location || redirects === MAX_REDIRECTS) return null;
        current = await assertSafeRemoteUrl(new URL(String(location), current).toString());
        continue;
      }
      break;
    }
    const finalResponse = res as AxiosResponse | null;
    if (!finalResponse || typeof finalResponse.data !== "string") return null;
    const contentType = String(finalResponse.headers?.["content-type"] ?? "").toLowerCase();
    if (
      contentType &&
      !contentType.includes("text/html") &&
      !contentType.includes("application/xhtml")
    ) {
      return null;
    }
    const meta = parseHtmlMetadata(finalResponse.data, current.toString());
    if (!meta.title && !meta.description && !meta.image) return null;
    return { url: current.toString(), ...meta };
  } catch {
    return null;
  }
}
