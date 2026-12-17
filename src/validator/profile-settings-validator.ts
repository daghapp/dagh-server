import { z } from "zod";
import { genderSchema } from "./genderValidation.js";
import { ethnicitySchema } from "./ethnicityValidation.js";
import { dateOfBirthSchema } from "./date-of-birth.js";
import { normalizeProfilePayload } from "./profile-payload.js";

export const profileSettingsSchema = z.preprocess(
  (value) => normalizeProfilePayload(value, ["fullName", "gender", "ethnicity"]),
  z.object({
    fullName: z.string().min(2, "Full name must be at least 2 characters long").max(120).optional(),
    gender: genderSchema.optional(),
    dateOfBirth: dateOfBirthSchema.optional(),
    ethnicity: ethnicitySchema.optional(),
  }),
);

export type ProfileSettingsInput = z.infer<typeof profileSettingsSchema>;
