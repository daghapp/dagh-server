import { z } from "zod";
import { genderSchema } from "./genderValidation.js";
import { ethnicitySchema } from "./ethnicityValidation.js";
import { isAdult } from "../helpers/age.js";

export const profileSettingsSchema = z.object({
  fullName: z.string().min(2, "Full name must be at least 2 characters long").max(120).optional(),
  gender: genderSchema.optional(),
  dateOfBirth: z.coerce
    .date({ message: "Invalid date of birth" })
    .refine((date) => date.getTime() < Date.now(), {
      message: "Date of birth must be in the past",
    })
    .refine((date) => isAdult(date), {
      message: "You must be at least 18 years old",
    })
    .optional(),
  ethnicity: ethnicitySchema.optional(),
});

export type ProfileSettingsInput = z.infer<typeof profileSettingsSchema>;
