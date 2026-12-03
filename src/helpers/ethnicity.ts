import type { Ethnicity } from "../../generated/prisma/enums.js";

export const ETHNICITY_VALUES = [
  "African",
  "Asian",
  "Black_African_American",
  "Caribbean",
  "Caucassian_White",
  "Hispanic_Latino",
  "Middle_Eastern",
  "Mixed",
  "Native_American_Indigenous",
  "Pacific_Islander",
  "Other",
] as const satisfies readonly Ethnicity[];

const ETHNICITY_ALIASES: Record<string, Ethnicity> = {
  AFRICAN: "African",
  ASIAN: "Asian",
  BLACK_AFRICAN_AMERICAN: "Black_African_American",
  BLACK_AMERICAN: "Black_African_American",
  AFRICAN_AMERICAN: "Black_African_American",
  BLACK: "Black_African_American",
  CARIBBEAN: "Caribbean",
  CAUCASSIAN_WHITE: "Caucassian_White",
  CAUCASIAN_WHITE: "Caucassian_White",
  CAUCASSIAN: "Caucassian_White",
  CAUCASIAN: "Caucassian_White",
  WHITE: "Caucassian_White",
  HISPANIC_LATINO: "Hispanic_Latino",
  HISPANIC_OR_LATINO: "Hispanic_Latino",
  HISPANIC: "Hispanic_Latino",
  LATINO: "Hispanic_Latino",
  LATINA: "Hispanic_Latino",
  MIDDLE_EASTERN: "Middle_Eastern",
  MIDDLE_EAST: "Middle_Eastern",
  ARAB: "Middle_Eastern",
  MIXED: "Mixed",
  MIXED_RACE: "Mixed",
  MULTIRACIAL: "Mixed",
  BI_RACIAL: "Mixed",
  NATIVE_AMERICAN_INDIGENOUS: "Native_American_Indigenous",
  NATIVE_AMERICAN: "Native_American_Indigenous",
  AMERICAN_INDIAN: "Native_American_Indigenous",
  AMERICAN_INDIAN_ALASKA_NATIVE: "Native_American_Indigenous",
  INDIGENOUS: "Native_American_Indigenous",
  PACIFIC_ISLANDER: "Pacific_Islander",
  PACIFIC_ISLANDER_NATIVE_HAWAIIAN: "Pacific_Islander",
  NATIVE_HAWAIIAN_PACIFIC_ISLANDER: "Pacific_Islander",
  OTHER: "Other",
};

export function normalizeEthnicity(value: string | null | undefined): Ethnicity | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  if ((ETHNICITY_VALUES as readonly string[]).includes(trimmed)) {
    return trimmed as Ethnicity;
  }

  const normalized = trimmed
    .toUpperCase()
    .replace(/[\s\-/]+/g, "_");

  return ETHNICITY_ALIASES[normalized] ?? null;
}
