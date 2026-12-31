/**
 * ISO-3166-1 alpha-2 country codes blocked from accessing the app.
 * Keep this list in sync with the AllowedCountry seed/DB policy.
 */
export const BLOCKED_COUNTRY_CODES = new Set(["NG", "BD", "IN"]);

/** E.164 calling codes for blocked countries. */
export const BLOCKED_PHONE_COUNTRY_CODES = ["+234", "+880", "+91"];

export function isBlockedPhoneNumber(phone: string | null | undefined): boolean {
  if (!phone) return false;
  const normalized = phone.trim().replace(/[\s()-]/g, "");
  return BLOCKED_PHONE_COUNTRY_CODES.some((code) => normalized.startsWith(code));
}
