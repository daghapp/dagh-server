import { describe, expect, it } from "vitest";
import { profileSettingsSchema } from "../src/validator/profile-settings-validator.js";

describe("profileSettingsSchema", () => {
  it("accepts an empty update", () => {
    const result = profileSettingsSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("accepts all fields", () => {
    const result = profileSettingsSchema.safeParse({
      fullName: "Ama Mensah",
      gender: "FEMALE",
      dateOfBirth: "1995-06-15",
      ethnicity: "African",
    });
    expect(result.success).toBe(true);
  });

  it("normalizes legacy gender values", () => {
    const result = profileSettingsSchema.safeParse({ gender: "man" });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.gender).toBe("MALE");
  });

  it("rejects an invalid gender", () => {
    const result = profileSettingsSchema.safeParse({ gender: "UNKNOWN" });
    expect(result.success).toBe(false);
  });

  it("normalizes the correct Caucasian spelling to the stored enum value", () => {
    const result = profileSettingsSchema.safeParse({ ethnicity: "Caucasian_White" });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.ethnicity).toBe("Caucassian_White");
  });

  it("normalizes human-readable ethnicity labels", () => {
    const result = profileSettingsSchema.safeParse({ ethnicity: "Black/African American" });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.ethnicity).toBe("Black_African_American");
  });

  it("rejects an invalid ethnicity", () => {
    const result = profileSettingsSchema.safeParse({ ethnicity: "Martian" });
    expect(result.success).toBe(false);
  });

  it("rejects a date of birth in the future", () => {
    const result = profileSettingsSchema.safeParse({ dateOfBirth: "2099-01-01" });
    expect(result.success).toBe(false);
  });

  it("rejects an under-18 date of birth", () => {
    const date = new Date();
    date.setUTCFullYear(date.getUTCFullYear() - 17);
    const result = profileSettingsSchema.safeParse({
      dateOfBirth: date.toISOString().slice(0, 10),
    });
    expect(result.success).toBe(false);
  });

  it("accepts a date of birth on the 18th birthday", () => {
    const date = new Date();
    date.setUTCFullYear(date.getUTCFullYear() - 18);
    const result = profileSettingsSchema.safeParse({
      dateOfBirth: date.toISOString().slice(0, 10),
    });
    expect(result.success).toBe(true);
  });

  it("rejects a short fullName", () => {
    const result = profileSettingsSchema.safeParse({ fullName: "A" });
    expect(result.success).toBe(false);
  });

  it("accepts a dob alias for dateOfBirth", () => {
    const result = profileSettingsSchema.safeParse({ dob: "1975-03-15" });
    expect(result.success).toBe(true);
    expect(result.data?.dateOfBirth).toBeInstanceOf(Date);
  });
});
