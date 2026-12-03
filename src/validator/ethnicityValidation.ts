import { z } from "zod";
import { normalizeEthnicity } from "../helpers/ethnicity.js";

export const ethnicitySchema = z.string().transform((value, ctx) => {
  const ethnicity = normalizeEthnicity(value);
  if (!ethnicity) {
    ctx.addIssue({ code: "custom", message: "Invalid ethnicity value" });
    return z.NEVER;
  }
  return ethnicity;
});
