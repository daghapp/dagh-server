import { Request, Response, NextFunction } from "express";
import { fail } from "../helpers/response.js";
import { isAdult, MINIMUM_ADULT_AGE } from "../helpers/age.js";

/**
 * Server-side 18+ gate for adult-only surfaces (dating, chat, calls).
 *
 * The app's date pickers already refuse under-18 birth dates, but a client
 * check is advisory: the request can be replayed, the stored date of birth can
 * predate the check, and a modified app skips it entirely. This runs after
 * `protectedRoute` (which loads `req.user.dateOfBirth` from the database on
 * every request) and is the authority, not the picker.
 *
 * A missing date of birth is rejected too. "We don't know" is not "adult", and
 * letting it through would make clearing the field a way around the gate.
 */
export interface RequireAdultOptions {
  /**
   * Prefer `req.body.dateOfBirth` (a validated Date from the route's schema)
   * over the stored value. Profile-setup routes use this because an account
   * with no stored date of birth must still be able to save the form that
   * supplies one — the exact gate this middleware enforces.
   */
  allowDateOfBirthFromBody?: boolean;
}

export function requireAdult(action?: string, options: RequireAdultOptions = {}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user?.id) {
      return fail(res, 401, "Unauthorized");
    }

    const bodyDateOfBirth = options.allowDateOfBirthFromBody
      ? (req.body as { dateOfBirth?: Date | string | null } | undefined)?.dateOfBirth
      : undefined;
    const dateOfBirth = bodyDateOfBirth ?? user.dateOfBirth;

    if (!dateOfBirth) {
      return fail(res, 403, {
        code: "DATE_OF_BIRTH_REQUIRED",
        message: "Add your date of birth in your profile settings before using this feature",
        action: action ?? null,
        minimumAge: MINIMUM_ADULT_AGE,
      });
    }

    if (!isAdult(dateOfBirth)) {
      return fail(res, 403, {
        code: "AGE_RESTRICTED",
        message: "You must be at least 18 years old to use this feature",
        action: action ?? null,
        minimumAge: MINIMUM_ADULT_AGE,
      });
    }

    next();
  };
}
