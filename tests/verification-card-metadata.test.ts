import { describe, expect, it, vi } from "vitest";
import { hashDocNumber, hashDocumentText } from "../src/helpers/document-identity.js";

const tx = {
  $queryRaw: vi.fn().mockResolvedValue([{ value: 1n }]),
  verificationCard: {
    findMany: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    update: vi.fn(),
    findUniqueOrThrow: vi.fn(),
  },
  userCardLink: {
    create: vi.fn().mockResolvedValue({ id: "link-1", context: "dating", isPrimary: true }),
    findFirst: vi.fn(),
    upsert: vi.fn(),
  },
  user: { update: vi.fn() },
};

const prismaMock = {
  $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  userCardLink: { findFirst: vi.fn() },
  datingApplication: { findUnique: vi.fn() },
  user: { findUnique: vi.fn() },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));

const { submitCard } =
  await import("../src/modules/verification-vault/verification-vault.service.js");

describe("card vault extracted metadata", () => {
  it("stores hashed number/MRZ and extracted fields, never the raw number", async () => {
    tx.verificationCard.findMany.mockResolvedValue([]);
    tx.verificationCard.create.mockImplementation(async (args: any) => ({
      id: "card-1",
      cardCode: "CRD-000001",
      status: args.data.status,
      gender: null,
      isGenderLocked: false,
    }));

    const result = await submitCard("user-1", {
      docType: "PASSPORT",
      issuer: "Ghana Immigration",
      country: "GH",
      docNumber: "G-123 456",
      expiryDate: new Date("2030-05-01T00:00:00Z"),
      storageKeyFront: "uploads/front",
      fullName: "Ama Mensah",
      dateOfBirth: new Date("1995-04-12T00:00:00Z"),
      sex: "F",
      nationality: "Ghanaian",
      issueDate: new Date("2020-05-01T00:00:00Z"),
      mrz: "P<GHA123456",
      address: "Accra, Ghana",
      context: "dating",
    });

    const data = tx.verificationCard.create.mock.calls[0][0].data;
    expect(data.docNumberHash).toBe(hashDocNumber("G-123 456"));
    expect(data.docNumberLast4).toBe("3456");
    expect(data.mrzHash).toBe(hashDocumentText("P<GHA123456"));
    expect(data.fullName).toBe("Ama Mensah");
    expect(data.dateOfBirth).toEqual(new Date("1995-04-12T00:00:00Z"));
    expect(data.sex).toBe("F");
    expect(data.nationality).toBe("Ghanaian");
    expect(data.issueDate).toEqual(new Date("2020-05-01T00:00:00Z"));
    expect(data.address).toBe("Accra, Ghana");
    expect(data).not.toHaveProperty("docNumber");
    expect(data).not.toHaveProperty("mrz");
    expect(result.reused).toBe(false);
  });
});
