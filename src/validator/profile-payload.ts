import { normalizeDateOfBirthKeys } from "./date-of-birth.js";

/**
 * Drops optional fields a form sent back empty.
 *
 * Screens commonly load a settings form from GET, then submit every field on
 * Save — including untouched ones serialized as `null` or `""`. Zod's
 * `.optional()` only accepts `undefined`, so a single empty field turned the
 * whole Save into a 400 even though the user only changed one value. Treating
 * those values as "not supplied" keeps the update to the fields actually set.
 */
export function omitEmptyFields(value: unknown, keys: readonly string[]): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = { ...(value as Record<string, unknown>) };
  for (const key of keys) {
    const field = record[key];
    if (field === null || (typeof field === "string" && field.trim() === "")) {
      delete record[key];
    }
  }
  return record;
}

/**
 * Shared preprocessor for profile-write payloads: accepts the date-of-birth
 * aliases, then removes empty optional fields so an untouched form control
 * does not block saving the edited one.
 */
export function normalizeProfilePayload(
  value: unknown,
  optionalFields: readonly string[],
): unknown {
  return omitEmptyFields(normalizeDateOfBirthKeys(value), optionalFields);
}
