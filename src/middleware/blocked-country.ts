import { Request, Response, NextFunction } from "express";
import { fail } from "../helpers/response.js";
import { evaluateIpAccess } from "../services/ip-reputation.service.js";

export {
  BLOCKED_COUNTRY_CODES,
  BLOCKED_PHONE_COUNTRY_CODES,
  isBlockedPhoneNumber,
} from "../config/blocked-access.js";

export function getRequestIp(req: Request): string {
  // `trust proxy` is configured in server.ts, so req.ip reflects the client IP.
  const ip = req.ip || req.socket.remoteAddress || "";
  // Normalize IPv6-mapped IPv4 addresses (::ffff:1.2.3.4).
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

function isExemptPath(path: string): boolean {
  return (
    path === "/health" ||
    path === "/" ||
    path.startsWith("/api-docs") ||
    path.startsWith("/webhooks/")
  );
}

/**
 * Rejects requests originating from blocked countries or VPN/proxy sources.
 * Unknown/unresolvable IPs fail open to avoid accidental lockouts from bad data.
 */
export async function blockedCountryGate(req: Request, res: Response, next: NextFunction) {
  try {
    if (isExemptPath(req.path)) return next();

    const ip = getRequestIp(req);
    if (!ip) return next();

    const decision = await evaluateIpAccess(ip);
    if (decision.blocked) {
      return fail(res, 403, "Access from this location is not permitted");
    }

    return next();
  } catch (error) {
    console.error("[blocked-country] gate failed open:", error);
    return next();
  }
}
