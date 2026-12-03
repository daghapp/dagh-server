export const CANONICAL_PUBLIC_ORIGIN = "https://api.diasporansync.com";

const LEGACY_HOST_PATTERN = /(^|\.)onrender\.com$/i;

export function canonicalizePublicUrl(value: string | undefined, fallbackPath: string): string {
  const trimmed = value?.trim();
  if (!trimmed) return `${CANONICAL_PUBLIC_ORIGIN}${fallbackPath}`;

  try {
    const url = new URL(trimmed);
    if (LEGACY_HOST_PATTERN.test(url.hostname)) {
      const canonical = new URL(CANONICAL_PUBLIC_ORIGIN);
      url.protocol = canonical.protocol;
      url.host = canonical.host;
    }
    return url.toString().replace(/\/+$/, "");
  } catch {
    return `${CANONICAL_PUBLIC_ORIGIN}${fallbackPath}`;
  }
}
