import jwt from "jsonwebtoken";
import type { ClientPlatform } from "../../helpers/client-platform.js";

export const SHARE_TYPES = [
  "profile",
  "event",
  "post",
  "brief",
  "app",
  "community-event",
  "webinar",
  "campaign",
] as const;

export type ShareType = (typeof SHARE_TYPES)[number];

/** Share types that resolve to a public `/share/:type/:id` page. */
export const PUBLIC_SHARE_TYPES = SHARE_TYPES.filter((type) => type !== "app") as ShareType[];

export function isShareType(value: unknown): value is ShareType {
  return typeof value === "string" && (SHARE_TYPES as readonly string[]).includes(value);
}

export interface DeepLinkTarget {
  type: ShareType;
  id: string;
}

export interface SmartLink {
  token: string;
  shareUrl: string;
  deepLink: string;
  deferredDeepLink: string;
  storeUrl: string;
  playStoreUrl: string;
  appStoreUrl: string;
  target: DeepLinkTarget;
}

const APP_SCHEME = (process.env.APP_DEEP_LINK_SCHEME || "diasporansync").trim();
const API_BASE_URL = (process.env.API_URL || "").replace(/\/$/, "");
const DEFAULT_PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.simplymark.diasporansync";
// The App Store listing can be configured directly, otherwise it is derived
// from the numeric App Store Connect ID already required for IAP verification.
const DEFAULT_APPLE_APP_ID = "6828555692";

function configuredPlayStoreUrl(): string {
  const configured = process.env.PLAY_STORE_URL?.trim();
  // Older env files used a Play Store search URL. Invite links must open the
  // app listing directly, so ignore search URLs instead of forwarding them.
  if (configured && !/\/store\/search\b/i.test(configured)) return configured;
  return DEFAULT_PLAY_STORE_URL;
}

function configuredAppStoreUrl(): string {
  const configured = process.env.APP_STORE_URL?.trim();
  if (configured) return configured;
  const appleId = process.env.APPLE_APP_APPLE_ID?.trim() || DEFAULT_APPLE_APP_ID;
  if (/^\d+$/.test(appleId)) return `https://apps.apple.com/app/id${appleId}`;
  return "";
}

const PLAY_STORE_URL = configuredPlayStoreUrl();
const APP_STORE_URL = configuredAppStoreUrl();
const DEEP_LINK_SECRET =
  process.env.DEEP_LINK_SECRET ||
  process.env.JWT_ACCESS_SECRET ||
  process.env.JWT_SECRET ||
  process.env.SESSIONSECRET;

if (!DEEP_LINK_SECRET && process.env.NODE_ENV !== "test") {
  throw new Error(
    "Missing JWT_ACCESS_SECRET (or DEEP_LINK_SECRET) environment variable for deep-link signing.",
  );
}

const JWT_SECRET = DEEP_LINK_SECRET ?? "deep-link-test-secret";

export function detectPlatform(userAgent: string): "android" | "ios" | "web" | "bot" {
  const ua = userAgent || "";
  if (
    /bot|crawler|spider|facebookexternalhit|whatsapp|twitterbot|slackbot|linkedinbot|telegrambot|googlebot/i.test(
      ua,
    )
  ) {
    return "bot";
  }
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "web";
}

export function createDeepLinkToken(target: DeepLinkTarget, inviterId?: string): string {
  const payload = {
    type: target.type,
    id: target.id,
    inviterId: inviterId || null,
    iat: Math.floor(Date.now() / 1000),
  };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "90d" });
}

export function verifyDeepLinkToken(
  token: string,
): (DeepLinkTarget & { inviterId?: string | null }) | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as {
      type: ShareType;
      id: string;
      inviterId?: string | null;
    };
    if (!decoded?.type || !decoded?.id) return null;
    return { type: decoded.type, id: decoded.id, inviterId: decoded.inviterId };
  } catch {
    return null;
  }
}

export function buildStoreUrl(platform: "android" | "ios" | "web" | "bot", token: string): string {
  if (platform === "ios") {
    if (!APP_STORE_URL) return PLAY_STORE_URL;
    const separator = APP_STORE_URL.includes("?") ? "&" : "?";
    return `${APP_STORE_URL}${separator}ct=diasporansync&pt=token-${encodeURIComponent(token)}`;
  }
  const separator = PLAY_STORE_URL.includes("?") ? "&" : "?";
  return `${PLAY_STORE_URL}${separator}referrer=${encodeURIComponent(`token=${token}`)}`;
}

export function buildDeepLink(target: DeepLinkTarget, token?: string): string {
  const base = `${APP_SCHEME}://share/${target.type}/${encodeURIComponent(target.id)}`;
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

export function buildDeferredDeepLink(token: string): string {
  return `${APP_SCHEME}://deferred?token=${encodeURIComponent(token)}`;
}

export async function createSmartLink(params: {
  type: ShareType;
  id: string;
  inviterId?: string;
  inviterName?: string;
  /** Platform of the caller requesting the link (choose the invite store listing). */
  platform?: ClientPlatform;
}): Promise<SmartLink> {
  const target: DeepLinkTarget = { type: params.type, id: params.id };
  const token = createDeepLinkToken(target, params.inviterId);
  const storePlatform = params.platform === "ios" ? "ios" : "android";
  const storeUrl = buildStoreUrl(storePlatform, token);
  const shareUrl =
    params.type === "app"
      ? storeUrl
      : `${API_BASE_URL}/share/${params.type}/${encodeURIComponent(params.id)}?token=${encodeURIComponent(token)}`;
  return {
    token,
    shareUrl,
    deepLink: buildDeepLink(target, token),
    deferredDeepLink: buildDeferredDeepLink(token),
    storeUrl,
    playStoreUrl: PLAY_STORE_URL,
    appStoreUrl: APP_STORE_URL,
    target,
  };
}

export async function resolveDeferredDeepLink(token: string): Promise<DeepLinkTarget | null> {
  const resolved = verifyDeepLinkToken(token);
  if (!resolved) return null;
  return { type: resolved.type, id: resolved.id };
}

export function getPlayStoreUrl(): string {
  return PLAY_STORE_URL;
}

export function getAppStoreUrl(): string {
  return APP_STORE_URL;
}

export function getAppScheme(): string {
  return APP_SCHEME;
}

// Aliases
export const generateSmartLink = createSmartLink;
export const generateDeepLink = createDeepLinkToken;
export const resolveDeepLink = resolveDeferredDeepLink;
export const resolveDeferredLink = resolveDeferredDeepLink;
export const claimDeferredDeepLink = resolveDeferredDeepLink;

export const createDeepLink = createDeepLinkToken;
export const resolveToken = resolveDeferredDeepLink;
export const resolveDeepLinkToken = resolveDeferredDeepLink;
export const getDeferredDeepLink = resolveDeferredDeepLink;
export const parseDeepLinkToken = verifyDeepLinkToken;
