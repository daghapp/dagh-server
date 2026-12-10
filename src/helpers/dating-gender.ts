import type { Gender } from "../../generated/prisma/enums.js";

export const VALID_GENDERS = [
  "MALE",
  "FEMALE",
  "OTHER",
  "NON_BINARY",
  "PREFER_NOT_TO_SAY",
] as const satisfies readonly Gender[];

const GENDER_ALIASES: Record<string, Gender> = {
  M: "MALE",
  MAN: "MALE",
  MALE: "MALE",
  BOY: "MALE",
  F: "FEMALE",
  W: "FEMALE",
  WOMAN: "FEMALE",
  FEMALE: "FEMALE",
  GIRL: "FEMALE",
  OTHER: "OTHER",
  NON_BINARY: "NON_BINARY",
  NONBINARY: "NON_BINARY",
  PREFER_NOT_TO_SAY: "PREFER_NOT_TO_SAY",
};

export function normalizeGender(value: string | null | undefined): Gender | null {
  if (typeof value !== "string") return null;
  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  return GENDER_ALIASES[normalized] ?? null;
}

export function oppositeGenderPreference(myGender: string | null | undefined): Gender[] {
  const gender = normalizeGender(myGender);
  if (gender === "MALE") return ["FEMALE"];
  if (gender === "FEMALE") return ["MALE"];
  return [];
}

export function canDatingInteract(
  viewerGender: string | null | undefined,
  targetGender: string | null | undefined,
): boolean {
  const allowed = oppositeGenderPreference(viewerGender);
  const target = normalizeGender(targetGender);
  return target !== null && allowed.includes(target);
}

/**
 * Human-readable reason a profile view was refused on gender grounds.
 *
 * Dating only matches opposite genders, so a view is refused either because the
 * two people are the same gender or because one side's gender is not a matchable
 * value (unset, non-binary, prefer not to say). The message names the actual
 * cause so the app can tell the user why instead of a generic failure.
 */
export function datingGenderBlockMessage(
  viewerGender: string | null | undefined,
  targetGender: string | null | undefined,
): string {
  const viewer = normalizeGender(viewerGender);
  const target = normalizeGender(targetGender);

  if (viewer && target && viewer === target) {
    if (viewer === "MALE") {
      return "You can only view dating profiles of people of a different gender. This member is also male.";
    }
    if (viewer === "FEMALE") {
      return "You can only view dating profiles of people of a different gender. This member is also female.";
    }
    return "You can only view dating profiles of people of a different gender. You and this member share the same gender.";
  }

  if (!target) {
    return "This member's gender isn't available, so their dating profile can't be shown.";
  }

  if (!viewer) {
    return "Set your gender in your profile to view dating profiles.";
  }

  if (target !== "MALE" && target !== "FEMALE") {
    return "This member's gender isn't one that can be matched on dating, so their profile can't be shown.";
  }

  return "You can only view dating profiles of people of a different gender.";
}
