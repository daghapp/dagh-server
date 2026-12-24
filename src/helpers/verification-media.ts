import jwt from "jsonwebtoken";
import { getProxyBaseUrl, isAllowedImageHost } from "./image-proxy.js";

const MEDIA_TOKEN_TTL_SECONDS = Number(process.env.VERIFICATION_MEDIA_URL_TTL_SECONDS || 300);

function mediaSecret(): string {
  return (
    process.env.VERIFICATION_MEDIA_SECRET ||
    process.env.JWT_ACCESS_SECRET ||
    "dagh-verification-media-dev-secret"
  );
}

export type VerificationMediaSide = "selfie" | "front" | "back";

export interface VerificationMediaTokenPayload {
  kind: "verification_media";
  verificationId: string;
  side: VerificationMediaSide;
  actorId: string | null;
}

export function createVerificationMediaToken(input: {
  verificationId: string;
  side: VerificationMediaSide;
  actorId?: string | null;
  expiresInSeconds?: number;
}): { token: string; expiresAt: Date } {
  const expiresInSeconds = Math.min(3600, input.expiresInSeconds ?? MEDIA_TOKEN_TTL_SECONDS);
  const token = jwt.sign(
    {
      kind: "verification_media",
      verificationId: input.verificationId,
      side: input.side,
      actorId: input.actorId ?? null,
    },
    mediaSecret(),
    { expiresIn: expiresInSeconds },
  );
  return { token, expiresAt: new Date(Date.now() + expiresInSeconds * 1000) };
}

export function verifyVerificationMediaToken(
  token: string | undefined | null,
): (VerificationMediaTokenPayload & { exp?: number }) | null {
  if (!token || typeof token !== "string") return null;
  try {
    const decoded = jwt.verify(token, mediaSecret()) as Record<string, unknown>;
    if (decoded.kind !== "verification_media") return null;
    if (typeof decoded.verificationId !== "string") return null;
    const side = decoded.side;
    if (side !== "selfie" && side !== "front" && side !== "back") return null;
    return {
      kind: "verification_media",
      verificationId: decoded.verificationId,
      side,
      actorId: typeof decoded.actorId === "string" ? decoded.actorId : null,
      exp: typeof decoded.exp === "number" ? decoded.exp : undefined,
    };
  } catch {
    return null;
  }
}

export function buildSignedVerificationMediaUrl(input: {
  verificationId: string;
  side: VerificationMediaSide;
  actorId?: string | null;
  expiresInSeconds?: number;
}): { url: string; expiresAt: string } {
  const { token, expiresAt } = createVerificationMediaToken(input);
  const base = getProxyBaseUrl().replace(/\/+$/, "");
  const path = `/admin/profile-verifications/${encodeURIComponent(
    input.verificationId,
  )}/media/${input.side}`;
  return {
    url: `${base}${path}?token=${encodeURIComponent(token)}`,
    expiresAt: expiresAt.toISOString(),
  };
}

export function buildSignedVerificationMediaSet(input: {
  verificationId: string | null | undefined;
  profile: Record<string, unknown> | null | undefined;
  actorId?: string | null;
}): {
  selfieUrl: string | null;
  cardFrontUrl: string | null;
  cardBackUrl: string | null;
  expiresAt: string | null;
} {
  const verificationId = input.verificationId;
  if (!verificationId) {
    return { selfieUrl: null, cardFrontUrl: null, cardBackUrl: null, expiresAt: null };
  }
  const profile = input.profile ?? {};
  const urls = Array.isArray(profile.bio_document_urls)
    ? (profile.bio_document_urls as unknown[]).filter((u): u is string => typeof u === "string")
    : [];
  let expiresAt: string | null = null;
  const sign = (side: VerificationMediaSide, present: boolean): string | null => {
    if (!present) return null;
    const signed = buildSignedVerificationMediaUrl({
      verificationId,
      side,
      actorId: input.actorId ?? null,
    });
    expiresAt = signed.expiresAt;
    return signed.url;
  };
  return {
    selfieUrl: sign("selfie", Boolean(profile.bio_profile_image_url)),
    cardFrontUrl: sign("front", Boolean(urls[0])),
    cardBackUrl: sign("back", Boolean(urls[1])),
    expiresAt,
  };
}

export function resolveVerificationMediaSource(
  profile: Record<string, unknown> | null | undefined,
  side: VerificationMediaSide,
): string | null {
  if (!profile) return null;
  if (side === "selfie") {
    return typeof profile.bio_profile_image_url === "string" ? profile.bio_profile_image_url : null;
  }
  const urls = Array.isArray(profile.bio_document_urls)
    ? (profile.bio_document_urls as unknown[])
    : [];
  const url = side === "front" ? urls[0] : urls[1];
  return typeof url === "string" && url ? url : null;
}

export function isAllowedVerificationMediaHost(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase();
  if (isAllowedImageHost(host)) return true;
  if (host.endsWith(".amazonaws.com") || host.endsWith(".googleusercontent.com")) return true;
  if (host === "storage.googleapis.com" || host.endsWith(".r2.cloudflarestorage.com")) return true;
  const extra = (process.env.VERIFICATION_MEDIA_ALLOWED_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return extra.includes(host);
}
