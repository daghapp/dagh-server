import geoip from "geoip-lite";
import { getRedisClient } from "../config/redis.js";
import { BLOCKED_COUNTRY_CODES } from "../config/blocked-access.js";

type ReputationResult = {
  blocked: boolean;
  reason?: string;
  country?: string | null;
};

const CACHE_TTL_SECONDS = 60 * 60 * 6; // 6 hours
const CACHE_PREFIX = "ip-reputation:v1:";
const LOOKUP_TIMEOUT_MS = 1500;

const ANONYMOUS_GEO_CODES = new Set(["A1", "A2"]);

function cacheKey(ip: string) {
  return `${CACHE_PREFIX}${ip}`;
}

function normalizeIp(ip: string): string {
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

function isPrivateIp(ip: string): boolean {
  return (
    ip === "127.0.0.1" ||
    ip === "::1" ||
    ip.startsWith("10.") ||
    ip.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip) ||
    ip.startsWith("fc") ||
    ip.startsWith("fd")
  );
}

async function getCached(ip: string): Promise<ReputationResult | null> {
  const redis = getRedisClient();
  if (!redis) return null;
  try {
    const raw = await redis.get(cacheKey(ip));
    return raw ? (JSON.parse(raw) as ReputationResult) : null;
  } catch {
    return null;
  }
}

async function setCached(ip: string, value: ReputationResult): Promise<void> {
  const redis = getRedisClient();
  if (!redis) return;
  try {
    await redis.set(cacheKey(ip), JSON.stringify(value), { EX: CACHE_TTL_SECONDS });
  } catch {
    // Best-effort cache.
  }
}

async function lookupProxyCheck(ip: string): Promise<ReputationResult | null> {
  const key = process.env.PROXYCHECK_API_KEY;
  if (!key) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
  try {
    const url = `https://proxycheck.io/v2/${encodeURIComponent(ip)}?key=${encodeURIComponent(key)}&vpn=1&asn=1&risk=1&short=0`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;

    const data = (await res.json()) as Record<string, unknown>;
    const record = data?.[ip];
    if (!record || typeof record !== "object") return null;

    const rec = record as Record<string, unknown>;
    const proxy = String(rec.proxy ?? "").toLowerCase();
    const type = String(rec.type ?? "").toLowerCase();
    const countryCode = String(rec.isocode ?? rec.country ?? "").toUpperCase();

    if (countryCode && BLOCKED_COUNTRY_CODES.has(countryCode)) {
      return { blocked: true, reason: "blocked_country", country: countryCode };
    }

    // ProxyCheck returns proxy: "yes" for VPN/proxy/TOR/hosting etc. when vpn=1.
    if (proxy === "yes") {
      return {
        blocked: true,
        reason: `vpn_or_proxy:${type || "detected"}`,
        country: countryCode || null,
      };
    }

    return { blocked: false, country: countryCode || null };
  } catch {
    return null; // fail open
  } finally {
    clearTimeout(timeout);
  }
}

async function lookupIpQualityScore(ip: string): Promise<ReputationResult | null> {
  const key = process.env.IPQS_API_KEY;
  if (!key) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
  try {
    const url = `https://ipqualityscore.com/api/json/ip/${encodeURIComponent(key)}/${encodeURIComponent(ip)}?strictness=1&allow_public_access_points=true`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;

    const data = (await res.json()) as Record<string, unknown>;
    if (data?.success === false) return null;

    const countryCode = String(data?.country_code ?? "").toUpperCase();
    if (countryCode && BLOCKED_COUNTRY_CODES.has(countryCode)) {
      return { blocked: true, reason: "blocked_country", country: countryCode };
    }

    const isVpn = Boolean(data?.vpn);
    const isTor = Boolean(data?.tor);
    const isProxy = Boolean(data?.proxy);
    const isRecentAbuse = Boolean(data?.recent_abuse);
    const fraudScore = Number(data?.fraud_score ?? 0);

    if (isVpn || isTor || isProxy || (isRecentAbuse && fraudScore >= 90)) {
      return {
        blocked: true,
        reason: isTor ? "tor" : isVpn ? "vpn" : isProxy ? "proxy" : "abusive_ip",
        country: countryCode || null,
      };
    }

    return { blocked: false, country: countryCode || null };
  } catch {
    return null; // fail open
  } finally {
    clearTimeout(timeout);
  }
}

async function lookupExternalReputation(ip: string): Promise<ReputationResult | null> {
  // Prefer explicit provider; otherwise use whichever key is configured.
  const provider = (process.env.IP_REPUTATION_PROVIDER || "").toLowerCase();
  if (provider === "proxycheck" || (!provider && process.env.PROXYCHECK_API_KEY)) {
    return lookupProxyCheck(ip);
  }
  if (provider === "ipqs" || (!provider && process.env.IPQS_API_KEY)) {
    return lookupIpQualityScore(ip);
  }
  return null;
}

export async function evaluateIpAccess(ipRaw: string): Promise<ReputationResult> {
  const ip = normalizeIp(ipRaw);
  if (!ip || isPrivateIp(ip)) return { blocked: false, country: null };

  const lookup = geoip.lookup(ip);
  const country = lookup?.country?.toUpperCase() ?? null;

  if (country && BLOCKED_COUNTRY_CODES.has(country)) {
    return { blocked: true, reason: "blocked_country", country };
  }

  // GeoIP-lite uses A1/A2 for anonymous proxy/satellite providers.
  if (country && ANONYMOUS_GEO_CODES.has(country)) {
    return { blocked: true, reason: "anonymous_proxy", country };
  }

  const cached = await getCached(ip);
  if (cached) {
    // Always re-apply local blocked-country policy in case config changed.
    if (cached.country && BLOCKED_COUNTRY_CODES.has(cached.country.toUpperCase())) {
      return { blocked: true, reason: "blocked_country", country: cached.country.toUpperCase() };
    }
    return cached;
  }

  const external = await lookupExternalReputation(ip);
  const result: ReputationResult = external ?? { blocked: false, country };
  await setCached(ip, result);
  return result;
}
