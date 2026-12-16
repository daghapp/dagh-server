import { z } from "zod";
import { isAdult } from "../helpers/age.js";

/**
 * The one date-of-birth rule for every account-level write.
 *
 * Kept in one place because the same value is accepted by three different
 * endpoints (`PATCH /profile`, `PATCH /profile/account` and the dating profile
 * forms); when each declared its own chain they drifted, and a date valid on one
 * screen could be rejected on another. `dateOfBirth` is the canonical JSON name;
 * `dob` and `date_of_birth` are accepted through the shim below because a
 * mismatch there is silently dropped by the object schemas.
 */
export const dateOfBirthSchema = z.coerce
  .date({ message: "Invalid date of birth" })
  .refine((date) => date.getTime() < Date.now(), {
    message: "Date of birth must be in the past",
  })
  .refine((date) => isAdult(date), {
    message: "You must be at least 18 years old",
  });

/**
 * Compatibility shim for the field name.
 *
 * `dateOfBirth` is the contract, but clients have historically used `dob` and
 * `date_of_birth` too. Zod objects strip unknown keys, so a client using either
 * of those gets a `200` with the field unchanged — the exact "I entered it but
 * the server says it is missing" symptom. Mapping the aliases here means the
 * value is saved whichever name the app sends; the canonical name still wins if
 * more than one is present.
 */
export function normalizeDateOfBirthKeys(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (record.dateOfBirth != null) return value;
  const alias = record.dob ?? record.date_of_birth;
  if (alias === undefined) return value;
  return { ...record, dateOfBirth: alias };
}
