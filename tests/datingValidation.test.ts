import { describe, expect, it } from "vitest";
import {
  datingContactSyncSchema,
  datingLocationSchema,
  datingProfileSchema,
  discoveryPreferenceSchema,
  swipeSchema,
} from "../src/validator/datingValidation.js";

describe("datingProfileSchema", () => {
  it("accepts a minimal update", () => {
    const result = datingProfileSchema.safeParse({ headline: "Adventurer" });
    expect(result.success).toBe(true);
  });

  it("rejects photos over the 9-photo limit", () => {
    const photos = Array.from({ length: 10 }, (_, i) => `https://img.example.com/${i}.jpg`);
    const result = datingProfileSchema.safeParse({ photos });
    expect(result.success).toBe(false);
  });

  it("rejects invalid photo URLs", () => {
    const result = datingProfileSchema.safeParse({ photos: ["not-a-url"] });
    expect(result.success).toBe(false);
  });

  it("rejects an invalid lookingFor value", () => {
    const result = datingProfileSchema.safeParse({ lookingFor: "BOGUS" });
    expect(result.success).toBe(false);
  });

  it("accepts the full profile-settings payload", () => {
    const result = datingProfileSchema.safeParse({
      location: "Accra, Ghana",
      degree: "BSc Computer Science",
      university: "University of Ghana",
      profession: "Software Engineer",
      industry: "Technology",
      workLocation: "Accra",
      languages: ["English", "Twi"],
      religion: "Christianity",
      hometown: "Kumasi",
      lookingFor: "LONG_TERM_PARTNER",
      interests: ["Cooking", "Photography", "Tech"],
    });
    expect(result.success).toBe(true);
  });

  it("rejects a non-string location", () => {
    const result = datingProfileSchema.safeParse({ location: 123 });
    expect(result.success).toBe(false);
  });

  it("rejects non-string entries in languages", () => {
    const result = datingProfileSchema.safeParse({ languages: ["English", 42] });
    expect(result.success).toBe(false);
  });

  it("rejects an over-long religion value", () => {
    const result = datingProfileSchema.safeParse({ religion: "x".repeat(61) });
    expect(result.success).toBe(false);
  });

  it("accepts account-level fields from the creation form", () => {
    const result = datingProfileSchema.safeParse({
      fullName: "Ama Mensah",
      gender: "FEMALE",
      dateOfBirth: "1995-06-15",
      ethnicity: "African",
    });
    expect(result.success).toBe(true);
  });

  it("normalizes legacy account gender values", () => {
    const result = datingProfileSchema.safeParse({ gender: " woman " });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.gender).toBe("FEMALE");
  });

  it("rejects an invalid account gender", () => {
    const result = datingProfileSchema.safeParse({ gender: "UNKNOWN" });
    expect(result.success).toBe(false);
  });

  it("rejects an invalid account ethnicity", () => {
    const result = datingProfileSchema.safeParse({ ethnicity: "Martian" });
    expect(result.success).toBe(false);
  });

  it("rejects an account date of birth in the future", () => {
    const result = datingProfileSchema.safeParse({ dateOfBirth: "2099-01-01" });
    expect(result.success).toBe(false);
  });

  it("rejects an account date of birth under 18", () => {
    const date = new Date();
    date.setUTCFullYear(date.getUTCFullYear() - 17);
    const result = datingProfileSchema.safeParse({
      dateOfBirth: date.toISOString().slice(0, 10),
    });
    expect(result.success).toBe(false);
  });

  it("accepts an account date of birth on the 18th birthday", () => {
    const date = new Date();
    date.setUTCFullYear(date.getUTCFullYear() - 18);
    const result = datingProfileSchema.safeParse({
      dateOfBirth: date.toISOString().slice(0, 10),
    });
    expect(result.success).toBe(true);
  });
  it("accepts and normalizes tiered heritage fields", () => {
    const result = datingProfileSchema.safeParse({
      heritageIdentities: ["Ghanaian", "african diaspora"],
      ghanaianHeritage: ["Ashanti", "ga adangbe"],
      diasporaRoots: ["Jamaican", "black british"],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.heritageIdentities).toEqual(["GHANAIAN", "AFRICAN_DIASPORA"]);
      expect(result.data.ghanaianHeritage).toEqual(["ASANTE", "GA_ADANGME"]);
      expect(result.data.diasporaRoots).toEqual(["JAMAICAN", "BLACK_BRITISH"]);
    }
  });

  it("rejects an unknown heritage value", () => {
    const result = datingProfileSchema.safeParse({ heritageIdentities: ["Martian"] });
    expect(result.success).toBe(false);
  });

  it("accepts the universal relationship intents", () => {
    for (const lookingFor of ["MARRIAGE", "LIFE_PARTNER", "CASUAL"]) {
      expect(datingProfileSchema.safeParse({ lookingFor }).success).toBe(true);
    }
  });

  it("accepts the free-text education and profession pills", () => {
    const result = datingProfileSchema.safeParse({
      degree: "High School/Secondary",
      profession: "Business/Entrepreneurship",
    });
    expect(result.success).toBe(true);

    for (const degree of ["Vocational/Technical", "Any Education"]) {
      expect(datingProfileSchema.safeParse({ degree }).success).toBe(true);
    }
    for (const profession of ["Creative/Media", "Trades/Agriculture", "Public Service"]) {
      expect(datingProfileSchema.safeParse({ profession }).success).toBe(true);
    }
  });

  it("accepts a date_of_birth alias", () => {
    const result = datingProfileSchema.safeParse({ date_of_birth: "1990-01-01" });
    expect(result.success).toBe(true);
    expect(result.data?.dateOfBirth).toBeInstanceOf(Date);
  });
});

describe("discoveryPreferenceSchema", () => {
  it("accepts valid preferences", () => {
    const result = discoveryPreferenceSchema.safeParse({
      genderPreference: ["MALE", "FEMALE"],
      minAge: 25,
      maxAge: 35,
      maxDistanceKm: 100,
      showProfile: true,
    });
    expect(result.success).toBe(true);
  });

  it("accepts null location fields (apply filters clears location)", () => {
    const result = discoveryPreferenceSchema.safeParse({
      locationLat: null,
      locationLng: null,
      locationName: null,
    });
    expect(result.success).toBe(true);
  });

  it("rejects minAge below 18", () => {
    const result = discoveryPreferenceSchema.safeParse({ minAge: 16 });
    expect(result.success).toBe(false);
  });

  it("rejects invalid gender preference", () => {
    const result = discoveryPreferenceSchema.safeParse({ genderPreference: ["UNKNOWN"] });
    expect(result.success).toBe(false);
  });

  it("accepts and normalizes the two-way discovery scope", () => {
    const result = discoveryPreferenceSchema.safeParse({
      globalDiscovery: false,
      countryCode: "gh",
      region: "Greater Accra",
      city: "Accra",
      heritagePreference: ["Ghanaian"],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.countryCode).toBe("GH");
      expect(result.data.region).toBe("Greater Accra");
      expect(result.data.heritagePreference).toEqual(["GHANAIAN"]);
    }
  });

  it("rejects a malformed country code", () => {
    const result = discoveryPreferenceSchema.safeParse({ countryCode: "Ghana" });
    expect(result.success).toBe(false);
  });

  it("accepts null scope fields (clearing the filter)", () => {
    const result = discoveryPreferenceSchema.safeParse({
      countryCode: null,
      region: null,
      city: null,
    });
    expect(result.success).toBe(true);
  });
});

describe("swipeSchema", () => {
  it("accepts a valid swipe", () => {
    const result = swipeSchema.safeParse({
      targetId: "5b4e8a1c-7f9d-4e2b-9c3a-1f6d0e5a2b8c",
      direction: "LIKE",
    });
    expect(result.success).toBe(true);
  });

  it("rejects an invalid direction", () => {
    const result = swipeSchema.safeParse({
      targetId: "5b4e8a1c-7f9d-4e2b-9c3a-1f6d0e5a2b8c",
      direction: "MAYBE",
    });
    expect(result.success).toBe(false);
  });

  it("rejects a non-UUID target", () => {
    const result = swipeSchema.safeParse({ targetId: "abc", direction: "PASS" });
    expect(result.success).toBe(false);
  });
});

describe("datingContactSyncSchema", () => {
  it("accepts raw phone numbers with consent", () => {
    const result = datingContactSyncSchema.safeParse({
      contacts: ["+233201234567", { name: "Ama", phone: "0244000000" }],
      consent: true,
    });
    expect(result.success).toBe(true);
  });

  it("accepts pre-hashed contacts without consent", () => {
    const result = datingContactSyncSchema.safeParse({ hashes: ["a".repeat(64)] });
    expect(result.success).toBe(true);
  });

  it("preserves mixed device contact object fields used by matching", () => {
    const result = datingContactSyncSchema.safeParse({
      contacts: [
        {
          name: "Ama",
          phoneNumbers: [{ number: "+233201234567" }],
          emails: [{ email: "AMA@EXAMPLE.COM" }],
          customLabel: "mobile",
        },
        233551234567,
      ],
      consent: true,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      const first = result.data.contacts?.[0] as Record<string, unknown>;
      expect(first.phoneNumbers).toEqual([{ number: "+233201234567" }]);
      expect(first.emails).toEqual([{ email: "AMA@EXAMPLE.COM" }]);
      expect(first.customLabel).toBe("mobile");
      expect(result.data.contacts?.[1]).toBe(233551234567);
    }
  });

  it("rejects an empty contact list", () => {
    const result = datingContactSyncSchema.safeParse({ contacts: [] });
    expect(result.success).toBe(false);
  });
});

describe("datingLocationSchema", () => {
  it("accepts locationLat/locationLng", () => {
    const result = datingLocationSchema.safeParse({ locationLat: 5.6, locationLng: -0.18 });
    expect(result.success).toBe(true);
  });

  it("accepts latitude/longitude aliases", () => {
    const result = datingLocationSchema.safeParse({ latitude: 5.6, longitude: -0.18 });
    expect(result.success).toBe(true);
  });

  it("rejects missing coordinates", () => {
    const result = datingLocationSchema.safeParse({ locationName: "Accra" });
    expect(result.success).toBe(false);
  });

  it("rejects out-of-range coordinates", () => {
    const result = datingLocationSchema.safeParse({ locationLat: 100, locationLng: -0.18 });
    expect(result.success).toBe(false);
  });
});
