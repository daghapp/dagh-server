/**
 * Shared parsing/normalisation for post attachments.
 *
 * Clients may send explicit `images` and `videos` URL arrays, or the legacy
 * combined `mediaUrls` array. Both are persisted: `images`/`videos` make the
 * two media kinds easy to render, while `mediaUrls` stays the combined list
 * existing consumers already expect.
 */
export type MediaFieldName = "images" | "videos" | "mediaUrls";

export interface MediaFieldsInput {
  images?: string[];
  videos?: string[];
  mediaUrls?: string[];
}

export interface ResolvedMediaFields {
  images: string[];
  videos: string[];
  mediaUrls: string[];
}

const MEDIA_FIELDS: MediaFieldName[] = ["images", "videos", "mediaUrls"];

/**
 * Reads and validates the media arrays from a request body. Returns only the
 * fields the caller actually supplied so update endpoints can patch them
 * independently.
 */
export function parseMediaFields(body: Record<string, unknown>): MediaFieldsInput {
  const result: MediaFieldsInput = {};
  for (const field of MEDIA_FIELDS) {
    const value = body[field];
    if (value === undefined) continue;
    if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.trim())) {
      throw new Error(`${field} must be an array of non-empty URL strings`);
    }
    result[field] = value.map((item: string) => item.trim());
  }
  return result;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/** Builds the three persisted fields for a newly created post/thread. */
export function resolveMediaForCreate(data: MediaFieldsInput): ResolvedMediaFields {
  const images = unique(data.images ?? []);
  const videos = unique(data.videos ?? []);
  const mediaUrls = unique([...(data.mediaUrls ?? []), ...images, ...videos]);
  return { images, videos, mediaUrls };
}

/**
 * Builds a partial update for attachments. When images or videos change without
 * an explicit `mediaUrls`, the combined list is rebuilt from the new values.
 */
export function resolveMediaForUpdate(
  existing: { images?: string[]; videos?: string[] },
  data: MediaFieldsInput,
): MediaFieldsInput {
  const update: MediaFieldsInput = {};
  const images = data.images !== undefined ? unique(data.images) : existing.images;
  const videos = data.videos !== undefined ? unique(data.videos) : existing.videos;

  if (data.images !== undefined) update.images = images ?? [];
  if (data.videos !== undefined) update.videos = videos ?? [];

  if (data.mediaUrls !== undefined) {
    update.mediaUrls = unique(data.mediaUrls);
  } else if (data.images !== undefined || data.videos !== undefined) {
    update.mediaUrls = unique([...(images ?? []), ...(videos ?? [])]);
  }
  return update;
}
