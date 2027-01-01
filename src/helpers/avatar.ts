import cloudinary from "../config/cloudinary.js";

export type AvatarSource = {
  avatarKey?: string | null;
  avatarUpdatedAt?: Date | null;
  profileImageUrl?: string | null;
  profile?: {
    bio_profile_image_url?: string | null;
    profileUrl?: string | null;
  } | null;
};

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function versionParam(avatarUpdatedAt?: Date | null): string {
  if (!avatarUpdatedAt) return "";
  const v =
    avatarUpdatedAt instanceof Date
      ? avatarUpdatedAt.getTime()
      : new Date(avatarUpdatedAt).getTime();
  return Number.isFinite(v) ? String(v) : "";
}

function withVersion(url: string, avatarUpdatedAt?: Date | null): string {
  const v = versionParam(avatarUpdatedAt);
  if (!v) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}v=${encodeURIComponent(v)}`;
}

function resolveFromKey(avatarKey: string, avatarUpdatedAt?: Date | null): string | null {
  const key = avatarKey.trim();
  if (!key) return null;

  if (isHttpUrl(key)) return withVersion(key, avatarUpdatedAt);

  const cdnBase = process.env.AVATAR_CDN_BASE_URL?.trim().replace(/\/+$/, "");
  if (cdnBase) {
    return withVersion(`${cdnBase}/${key.replace(/^\/+/, "")}`, avatarUpdatedAt);
  }

  // Treat as a Cloudinary public ID when cloudinary is configured.
  if (process.env.CLOUDINARY_CLOUD_NAME) {
    try {
      const url = cloudinary.url(key, {
        secure: true,
        resource_type: "image",
        // Do not force a transformation that may break non-image keys; keep original.
      });
      if (url) return withVersion(url, avatarUpdatedAt);
    } catch {
      // fall through
    }
  }

  return null;
}

/**
 * Resolve the best avatar URL for a user. Prefers canonical avatarKey, then
 * legacy profile image fields. Returns null when no image is available so the
 * client can render a deterministic monogram fallback.
 */
export function resolveAvatarUrl(source: AvatarSource): string | null {
  const key = source.avatarKey?.trim();
  if (key) {
    const resolved = resolveFromKey(key, source.avatarUpdatedAt);
    if (resolved) return resolved;
  }

  const legacy =
    source.profile?.bio_profile_image_url?.trim() ||
    source.profile?.profileUrl?.trim() ||
    source.profileImageUrl?.trim() ||
    "";
  if (!legacy) return null;

  // Legacy URLs may already be versioned/CDN URLs; preserve as-is.
  return legacy;
}

export function avatarInitials(name?: string | null): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 1).toUpperCase();
  const first = parts[0]!.slice(0, 1);
  const last = parts[parts.length - 1]!.slice(0, 1);
  return `${first}${last}`.toUpperCase();
}

/**
 * Best-effort CDN cache bust for a Cloudinary avatar key. Safe to call when the
 * key is a URL or unknown provider; versioned avatar URLs already prevent stale
 * reads in feed responses.
 */
export async function bustAvatarCache(avatarKey?: string | null): Promise<void> {
  const key = avatarKey?.trim();
  if (!key || isHttpUrl(key) || !process.env.CLOUDINARY_CLOUD_NAME) return;
  try {
    await cloudinary.uploader.explicit(key, {
      type: "upload",
      invalidate: true,
      resource_type: "image",
    });
  } catch (error) {
    // Best-effort: versioned URLs already prevent stale reads.
    console.warn("[avatar] cache bust skipped", { key, error: (error as Error)?.message });
  }
}
