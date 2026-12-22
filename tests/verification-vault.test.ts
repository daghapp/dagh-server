import { describe, it, expect, vi, beforeEach } from "vitest";

const findFirst = vi.fn();
const datingApplicationFindUnique = vi.fn();
const userFindUnique = vi.fn();

vi.mock("../src/config/index.js", () => ({
  prisma: {
    userCardLink: { findFirst },
    datingApplication: { findUnique: datingApplicationFindUnique },
    user: { findUnique: userFindUnique },
  },
}));

const { computeDocFingerprint, normalizeDocNumber, assertGenderMutable, GenderLockedError } =
  await import("../src/modules/verification-vault/verification-vault.service.js");

beforeEach(() => {
  findFirst.mockReset();
  datingApplicationFindUnique.mockReset();
  userFindUnique.mockReset();
  datingApplicationFindUnique.mockResolvedValue(null);
  userFindUnique.mockResolvedValue(null);
});

describe("document fingerprint", () => {
  const base = {
    issuer: "Ghana Immigration",
    country: "GH",
    docType: "PASSPORT",
    docNumber: "G-123 456",
    expiryDate: new Date("2030-05-01T00:00:00Z"),
  };

  it("normalizes separators and case in the document number", () => {
    expect(normalizeDocNumber(" g-123 456 ")).toBe("G123456");
  });

  it("is stable across case and whitespace", () => {
    expect(
      computeDocFingerprint({
        ...base,
        issuer: "  ghana   immigration ",
        country: "gh",
        docType: "passport",
        docNumber: "g123456",
      }),
    ).toBe(computeDocFingerprint(base));
  });

  it("changes when the expiry changes", () => {
    expect(
      computeDocFingerprint({ ...base, expiryDate: new Date("2031-05-01T00:00:00Z") }),
    ).not.toBe(computeDocFingerprint(base));
  });

  it("changes when the document number changes", () => {
    expect(computeDocFingerprint({ ...base, docNumber: "G-123 457" })).not.toBe(
      computeDocFingerprint(base),
    );
  });
});

describe("gender lock guard", () => {
  it("allows any value when no locked card is linked", async () => {
    findFirst.mockResolvedValue(null);
    await expect(assertGenderMutable("user-1", "FEMALE")).resolves.toBeUndefined();
  });

  it("allows re-writing the locked value (mirror sync)", async () => {
    findFirst.mockResolvedValue({ card: { gender: "MALE" } });
    await expect(assertGenderMutable("user-1", "male")).resolves.toBeUndefined();
  });

  it("rejects a different value with the locked gender", async () => {
    findFirst.mockResolvedValue({ card: { gender: "MALE" } });
    await expect(assertGenderMutable("user-1", "FEMALE")).rejects.toBeInstanceOf(GenderLockedError);
  });

  it("does nothing when the field was not supplied", async () => {
    await expect(assertGenderMutable("user-1", undefined)).resolves.toBeUndefined();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("locks the gender once the dating application is approved", async () => {
    findFirst.mockResolvedValue(null);
    datingApplicationFindUnique.mockResolvedValue({ status: "APPROVED" });
    userFindUnique.mockResolvedValue({ gender: "MALE" });

    await expect(assertGenderMutable("user-1", "MALE")).resolves.toBeUndefined();
    await expect(assertGenderMutable("user-1", "FEMALE")).rejects.toBeInstanceOf(GenderLockedError);
  });

  it.each(["PENDING", "NEEDS_INFO", "REJECTED", "FLAGGED"])(
    "stays editable after the application is saved but not approved (%s)",
    async (status) => {
      findFirst.mockResolvedValue(null);
      datingApplicationFindUnique.mockResolvedValue({ status });

      await expect(assertGenderMutable("user-1", "FEMALE")).resolves.toBeUndefined();
      expect(userFindUnique).not.toHaveBeenCalled();
    },
  );
});
