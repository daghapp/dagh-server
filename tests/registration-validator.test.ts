import { describe, expect, it } from "vitest";
import { registrationSchema } from "../src/validator/password-auth-validator.js";

function yearsAgo(years: number): string {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date.toISOString().slice(0, 10);
}

const baseRegistration = {
  fullName: "Ama Mensah",
  phoneNumber: "+233201234567",
  gender: "FEMALE",
  email: "ama@example.com",
  password: "Str0ng!Pass",
};

describe("registrationSchema", () => {
  it("accepts an adult registration", () => {
    const result = registrationSchema.safeParse({
      ...baseRegistration,
      dateOfBirth: "1995-06-15",
    });
    expect(result.success).toBe(true);
  });

  it("rejects an under-18 registration", () => {
    const result = registrationSchema.safeParse({
      ...baseRegistration,
      dateOfBirth: yearsAgo(17),
    });
    expect(result.success).toBe(false);
  });

  it("rejects a registration on the day before the 18th birthday", () => {
    const date = new Date();
    date.setUTCFullYear(date.getUTCFullYear() - 18);
    date.setUTCDate(date.getUTCDate() + 1);
    const result = registrationSchema.safeParse({
      ...baseRegistration,
      dateOfBirth: date.toISOString().slice(0, 10),
    });
    expect(result.success).toBe(false);
  });
});
