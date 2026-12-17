import { z } from "zod";
import { isAdult } from "../helpers/age.js";

/**
 * The one date-of-birth rule for every account-level write.
 *
 * Kept in one place because the same value is accepted by three different
 * endpoints (`PATCH /profile`, `PATCH /profile/account` and the dating profile
 * forms); when each declared its own chain they drifted, and a date valid on one
 * screen could be rejected on another. `dateOfBirth` is the canonical JSON name;
 * `dob`, `date_of_birth`, `birthDate` and `birth_date` are accepted through the
 * shim below because a mismatch there is silently dropped by the object
 * schemas.
 */
export const dateOfBirthSchema = z.preprocess(
  parseDateOfBirthValue,
  z.coerce
    .date({ message: "Invalid date of birth" })
    .refine((date) => date.getTime() < Date.now(), {
      message: "Date of birth must be in the past",
    })
    .refine((date) => isAdult(date), {
      message: "You must be at least 18 years old",
    }),
);

/**
 * Normalizes the value before it reaches `Date`:
 * - empty strings/nulls mean "not supplied" (Zod's optional only accepts
 *   undefined, and a client serializing an untouched nullable field sends null)
 * - `DD/MM/YYYY` (and `DD-MM-YYYY`) dates, which V8 refuses to parse
 * - numeric timestamps in seconds (Apple/Unix seconds) are converted to ms;
 *   `new Date(631152000)` would otherwise land in January 1970.
 */
function parseDateOfBirthValue(value: unknown): unknown {
  if (value === null || value === undefined) return undefined;

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return undefined;

    const dayFirst = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(trimmed);
    if (dayFirst) {
      const a = Number(dayFirst[1]);
      const b = Number(dayFirst[2]);
      const year = Number(dayFirst[3]);
      // Slash dates are month-first by default (US clients); a first part over
      // 12 can only be a day, and a second part over 12 can only be a day-first
      // month/day pair.
      const [month, day] = a > 12 ? [b, a] : b > 12 ? [a, b] : [a, b];
      // Date.UTC avoids local-timezone drift on date-only values.
      return Date.UTC(year, month - 1, day);
    }

    return trimmed;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    // Epoch seconds since 1970 are ~1.8e9 today; milliseconds are ~1.8e12.
    // Anything below 1e11 is far too small to be a modern millisecond stamp.
    const abs = Math.abs(value);
    if (abs > 0 && abs < 1e11) return value * 1000;
    return value;
  }

  return value;
}

/**
 * Compatibility shim for the field name and empty values.
 *
 * `dateOfBirth` is the contract, but clients have historically used `dob`,
 * `date_of_birth`, `birthDate` and `birth_date` too. Zod objects strip unknown
 * keys, so a client using any of those gets a `200` with the field unchanged —
 * the exact "I entered it but the server says it is missing" symptom. Mapping
 * the aliases here means the value is saved whichever name the app sends; the
 * canonical name still wins if more than one is present.
 *
 * A `null` or empty-string `dateOfBirth` is removed rather than forwarded: an
 * untouched nullable form field serialized as `null` should mean "not part of
 * this update", not a 400 that blocks saving the rest of the screen.
 */
export function normalizeDateOfBirthKeys(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = { ...(value as Record<string, unknown>) };

  const alias =
    record.dob ?? record.date_of_birth ?? record.birthDate ?? record.birth_date ?? record.birthday;
  delete record.dob;
  delete record.date_of_birth;
  delete record.birthDate;
  delete record.birth_date;
  delete record.birthday;

  const current = record.dateOfBirth;
  if (
    current === null ||
    current === undefined ||
    (typeof current === "string" && current.trim() === "")
  ) {
    if (
      alias !== null &&
      alias !== undefined &&
      !(typeof alias === "string" && alias.trim() === "")
    ) {
      record.dateOfBirth = alias;
    } else {
      delete record.dateOfBirth;
    }
  }

  return record;
}
