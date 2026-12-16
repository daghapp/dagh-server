/**
 * Age arithmetic shared by every 18+ check.
 *
 * A date of birth is stored as a calendar date, so age must be counted in
 * calendar years, not by dividing a millisecond difference: `365.25` days is an
 * average, and around a birthday it is off by enough to reject someone on the
 * morning of their 18th birthday or to admit them a day early. The comparison
 * here walks the year/month/day fields instead.
 *
 * UTC fields are used deliberately. The server cannot know the user's timezone,
 * and the stored value is midnight UTC for a date-only input; reading it in the
 * server's local zone would shift the date by a day on any non-UTC host.
 */

export const MINIMUM_ADULT_AGE = 18;

/** Completed years between `dateOfBirth` and `now`, or null if unknown/invalid. */
export function calculateAge(
  dateOfBirth: Date | string | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!dateOfBirth) return null;

  const dob = dateOfBirth instanceof Date ? dateOfBirth : new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime()) || Number.isNaN(now.getTime())) return null;

  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < dob.getUTCDate())) {
    age -= 1;
  }
  return age;
}

/**
 * Whether the person is at least 18. An unknown or invalid date of birth is
 * not adult: a minor must never pass because the field was empty.
 */
export function isAdult(
  dateOfBirth: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  const age = calculateAge(dateOfBirth, now);
  return age !== null && age >= MINIMUM_ADULT_AGE;
}
