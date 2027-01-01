import { z } from "zod";
import { genderPreferenceSchema, genderSchema } from "./genderValidation.js";
import { ethnicitySchema } from "./ethnicityValidation.js";
import { dateOfBirthSchema } from "./date-of-birth.js";
import { normalizeProfilePayload } from "./profile-payload.js";
import {
  normalizeDiasporaRoot,
  normalizeGhanaianHeritage,
  normalizeHeritageIdentity,
} from "../helpers/heritage.js";

export const LOOKING_FOR_VALUES = [
  "LONG_TERM_PARTNER",
  "SHORT_TERM",
  "FRIENDSHIP",
  "NOT_SURE",
  // Universal intent labels (see the LookingFor enum).
  "MARRIAGE",
  "LIFE_PARTNER",
  "CASUAL",
] as const;

const lookingForSchema = z.enum(LOOKING_FOR_VALUES);

/**
 * Multi-select heritage field. Values are normalized to the catalog codes in
 * src/helpers/heritage.ts so the database never holds a label or a casing
 * variant that a later comparison would miss.
 */
const heritageListSchema = (
  normalize: (value: string) => string | null,
  max: number,
  message: string,
) =>
  z
    .array(
      z.string().transform((value, ctx) => {
        const normalized = normalize(value);
        if (!normalized) {
          ctx.addIssue({ code: "custom", message });
          return z.NEVER;
        }
        return normalized;
      }),
    )
    .max(max);

const countryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, "Country must be a 2-letter ISO code");

export const datingProfileSchema = z.preprocess(
  (value) => normalizeProfilePayload(value, ["fullName", "gender", "ethnicity"]),
  z.object({
    headline: z.string().max(80, "Headline must not exceed 80 characters").optional(),
    about: z.string().max(2000, "Bio must not exceed 2000 characters").optional(),
    photos: z.array(z.string().url("Invalid photo URL")).max(9, "Maximum of 9 photos").optional(),
    heightCm: z
      .number()
      .int()
      .min(120, "Height must be at least 120cm")
      .max(250, "Height must be at most 250cm")
      .optional(),
    interests: z.array(z.string().min(1).max(40)).max(20, "Maximum of 20 interests").optional(),
    lookingFor: lookingForSchema.optional(),

    // --- Basic Info ---
    location: z.string().max(120, "Location must not exceed 120 characters").optional(),

    // --- Education & Career ---
    degree: z.string().max(120).optional(),
    university: z.string().max(120).optional(),
    profession: z.string().max(120).optional(),
    industry: z.string().max(120).optional(),
    workLocation: z.string().max(120).optional(),

    // --- Cultural Background ---
    languages: z.array(z.string().min(1).max(40)).max(20, "Maximum of 20 languages").optional(),
    religion: z.string().max(60).optional(),
    hometown: z.string().max(120).optional(),

    // --- Account-level fields (set on the User, sourced from the profile creation forms) ---
    fullName: z.string().min(2, "Full name must be at least 2 characters long").max(120).optional(),
    gender: genderSchema.optional(),
    dateOfBirth: dateOfBirthSchema.optional(),
    ethnicity: ethnicitySchema.optional(),

    // --- Inclusive heritage (tiered) ---
    heritageIdentities: heritageListSchema(
      normalizeHeritageIdentity,
      4,
      "Invalid heritage identity",
    ).optional(),
    ghanaianHeritage: heritageListSchema(
      normalizeGhanaianHeritage,
      12,
      "Invalid Ghanaian heritage",
    ).optional(),
    diasporaRoots: heritageListSchema(
      normalizeDiasporaRoot,
      10,
      "Invalid diaspora root",
    ).optional(),
  }),
);

export type DatingProfileInput = z.infer<typeof datingProfileSchema>;

export const discoveryPreferenceSchema = z.object({
  lookingFor: lookingForSchema.optional(),
  genderPreference: genderPreferenceSchema.optional(),
  minAge: z.number().int().min(18).max(99).optional(),
  maxAge: z.number().int().min(18).max(99).optional(),
  maxDistanceKm: z.number().int().min(1).max(20000).optional(),
  globalDiscovery: z.boolean().optional(),
  // Two-way scope. Ignored while globalDiscovery is true.
  countryCode: countryCodeSchema.nullable().optional(),
  region: z.string().trim().max(120).nullable().optional(),
  city: z.string().trim().max(120).nullable().optional(),
  heritagePreference: heritageListSchema(
    normalizeHeritageIdentity,
    4,
    "Invalid heritage preference",
  ).optional(),
  locationLat: z.number().min(-90).max(90).nullable().optional(),
  locationLng: z.number().min(-180).max(180).nullable().optional(),
  locationName: z.string().max(120).nullable().optional(),
  showProfile: z.boolean().optional(),
  showOnlineStatus: z.boolean().optional(),
});

export type DiscoveryPreferenceInput = z.infer<typeof discoveryPreferenceSchema>;

export const swipeSchema = z.object({
  targetId: z.string().uuid("Invalid target user ID"),
  direction: z.enum(["LIKE", "SUPER_LIKE", "PASS"]),
});

export type SwipeInput = z.infer<typeof swipeSchema>;

// Device contact books come in several shapes (phone vs phoneNumber vs
// phoneNumbers arrays, emails arrays, numeric values, null fields). Keep every
// supplied key so the matching service can extract the hashes; Zod's default
// object stripping would otherwise turn a valid contact into an empty object
// and make the sync return success without matching anyone.
const contactEntrySchema = z.union([
  z.string().min(1, "Contact value must not be empty"),
  z.number(),
  z
    .object({
      name: z.string().max(240).nullable().optional(),
      firstName: z.string().max(120).nullable().optional(),
      lastName: z.string().max(120).nullable().optional(),
      phone: z.union([z.string(), z.number()]).nullable().optional(),
      phoneNumber: z.union([z.string(), z.number()]).nullable().optional(),
      number: z.union([z.string(), z.number()]).nullable().optional(),
      mobile: z.union([z.string(), z.number()]).nullable().optional(),
      phoneNumbers: z.array(z.unknown()).nullable().optional(),
      phones: z.array(z.unknown()).nullable().optional(),
      hash: z.string().min(1).nullable().optional(),
      phoneHash: z.string().min(1).nullable().optional(),
      hashes: z.array(z.unknown()).nullable().optional(),
      email: z.string().max(254).nullable().optional(),
      emails: z.array(z.unknown()).nullable().optional(),
    })
    .passthrough(),
]);

export const datingContactSyncSchema = z
  .object({
    contacts: z.array(contactEntrySchema).max(5000).optional(),
    phoneNumbers: z.array(contactEntrySchema).max(5000).optional(),
    phones: z.array(contactEntrySchema).max(5000).optional(),
    hashes: z.array(contactEntrySchema).max(5000).optional(),
    consent: z.boolean().optional(),
  })
  .refine(
    (body) =>
      [body.contacts, body.phoneNumbers, body.phones, body.hashes].some(
        (list) => Array.isArray(list) && list.length > 0,
      ),
    { message: "At least one contact is required" },
  );

export type DatingContactSyncInput = z.infer<typeof datingContactSyncSchema>;

export const datingLocationSchema = z
  .object({
    locationLat: z.number().min(-90).max(90).optional(),
    locationLng: z.number().min(-180).max(180).optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    locationName: z.string().max(120).nullable().optional(),
    countryCode: countryCodeSchema.nullable().optional(),
    region: z.string().trim().max(120).nullable().optional(),
    city: z.string().trim().max(120).nullable().optional(),
  })
  .refine(
    (body) =>
      (typeof body.locationLat === "number" && typeof body.locationLng === "number") ||
      (typeof body.latitude === "number" && typeof body.longitude === "number"),
    { message: "A valid latitude and longitude are required" },
  );

export type DatingLocationInput = z.infer<typeof datingLocationSchema>;
