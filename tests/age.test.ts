import { describe, expect, it } from "vitest";
import { calculateAge, isAdult, MINIMUM_ADULT_AGE } from "../src/helpers/age.js";

const at = (iso: string) => new Date(iso);

describe("calculateAge", () => {
  it("returns null for missing or invalid dates", () => {
    expect(calculateAge(null)).toBeNull();
    expect(calculateAge(undefined)).toBeNull();
    expect(calculateAge("not-a-date")).toBeNull();
  });

  it("counts a birthday as complete on the day itself", () => {
    expect(calculateAge("2000-06-15", at("2018-06-15T00:00:00Z"))).toBe(18);
  });

  it("does not count a birthday the day before", () => {
    expect(calculateAge("2000-06-15", at("2018-06-14T23:59:59Z"))).toBe(17);
  });

  it("handles leap-day birth dates", () => {
    expect(calculateAge("2000-02-29", at("2018-02-28T00:00:00Z"))).toBe(17);
    expect(calculateAge("2000-02-29", at("2018-03-01T00:00:00Z"))).toBe(18);
  });

  it("accepts both Date and string inputs", () => {
    expect(calculateAge(new Date("1990-01-01T00:00:00Z"), at("2020-01-01T00:00:00Z"))).toBe(30);
  });
});

describe("isAdult", () => {
  it("is false when the date of birth is unknown", () => {
    expect(isAdult(null)).toBe(false);
    expect(isAdult(undefined)).toBe(false);
  });

  it("is true on the 18th birthday", () => {
    expect(isAdult("2000-06-15", at("2018-06-15T00:00:00Z"))).toBe(true);
  });

  it("is false the day before the 18th birthday", () => {
    expect(isAdult("2000-06-15", at("2018-06-14T23:59:59Z"))).toBe(false);
  });

  it("uses the shared minimum age", () => {
    expect(MINIMUM_ADULT_AGE).toBe(18);
  });
});
