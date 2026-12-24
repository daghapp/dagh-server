import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { hashDocNumber, hashDocumentText } from "../src/helpers/document-identity.js";

const prismaMock = {
  userProfile: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  profileVerification: {
    upsert: vi.fn(),
  },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/helpers/ensure-user-profile.js", () => ({
  ensureUserProfile: vi.fn().mockResolvedValue({}),
}));

const { postBioDocument } =
  await import("../src/modules/profile-management/profile-bio-document.controller.js");

function createRes() {
  return {
    statusCode: 200,
    body: null as any,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: any) {
      this.body = body;
      return this;
    },
  };
}

describe("POST /verification/bio_document_urls", () => {
  beforeEach(() => {
    prismaMock.userProfile.findUnique.mockReset();
    prismaMock.userProfile.update.mockReset();
    prismaMock.profileVerification.upsert.mockReset();
  });

  it("stores only the hash and last four of the document number plus extracted metadata", async () => {
    prismaMock.userProfile.findUnique.mockResolvedValue(null);
    prismaMock.profileVerification.upsert.mockResolvedValue({});
    prismaMock.userProfile.update.mockImplementation(async (args: any) => ({
      bio_document_urls: args.data.bio_document_urls,
      bio_document_type: args.data.bio_document_type,
      bio_document_number_last4: args.data.bio_document_number_last4,
      bio_document_uploaded_at: args.data.bio_document_uploaded_at,
      bio_document_full_name: args.data.bio_document_full_name,
      bio_document_date_of_birth: args.data.bio_document_date_of_birth,
      bio_document_sex: args.data.bio_document_sex,
      bio_document_nationality: args.data.bio_document_nationality,
      bio_document_issuer: args.data.bio_document_issuer,
      bio_document_issue_date: args.data.bio_document_issue_date,
      bio_document_expiry_date: args.data.bio_document_expiry_date,
      bio_document_mrz_hash: args.data.bio_document_mrz_hash,
      bio_document_address: args.data.bio_document_address,
    }));

    const res = createRes();
    const dob = new Date("1995-04-12T00:00:00Z");
    await postBioDocument(
      {
        user: { id: "user-1" },
        body: {
          bio_document_urls: ["https://cdn.example.com/front.jpg"],
          bio_document_type: "GHANA_CARD",
          bio_document_number: "GHA-123456789-0",
          bio_document_full_name: "Ama Mensah",
          bio_document_date_of_birth: dob,
          bio_document_mrz: "IDGHA1234567890",
        },
      } as unknown as Request,
      res as unknown as Response,
    );

    expect(res.statusCode).toBe(200);
    const updateArgs = prismaMock.userProfile.update.mock.calls[0][0];
    expect(updateArgs.data.bio_document_number_hash).toBe(hashDocNumber("GHA-123456789-0"));
    expect(updateArgs.data.bio_document_number_last4).toBe("7890");
    expect(updateArgs.data.bio_document_mrz_hash).toBe(hashDocumentText("IDGHA1234567890"));
    expect(updateArgs.data).not.toHaveProperty("bio_document_number");
    expect(updateArgs.data.bio_document_full_name).toBe("Ama Mensah");
    expect(updateArgs.data.bio_document_date_of_birth).toBe(dob);

    // Duplicate lookup uses the normalized hash, not the plaintext number.
    expect(prismaMock.userProfile.findUnique.mock.calls[0][0]).toEqual({
      where: { bio_document_number_hash: hashDocNumber("GHA-123456789-0") },
      select: { userId: true },
    });

    // The response never echoes the raw number.
    expect(res.body.data.bio_document_number_last4).toBe("7890");
    expect(res.body.data).not.toHaveProperty("bio_document_number");
    expect(res.body.data.bio_document_mrz_provided).toBe(true);
  });

  it("rejects a number already hashed on another account", async () => {
    prismaMock.userProfile.findUnique.mockResolvedValue({ userId: "other-user" });
    const res = createRes();

    await postBioDocument(
      {
        user: { id: "user-1" },
        body: {
          bio_document_urls: ["https://cdn.example.com/front.jpg"],
          bio_document_number: "G12345678",
        },
      } as unknown as Request,
      res as unknown as Response,
    );

    expect(res.statusCode).toBe(409);
    expect(prismaMock.userProfile.update).not.toHaveBeenCalled();
  });

  it("allows the same user to resubmit their own number", async () => {
    prismaMock.userProfile.findUnique.mockResolvedValue({ userId: "user-1" });
    prismaMock.profileVerification.upsert.mockResolvedValue({});
    prismaMock.userProfile.update.mockImplementation(async (args: any) => ({
      bio_document_urls: args.data.bio_document_urls,
      bio_document_type: args.data.bio_document_type,
      bio_document_number_last4: args.data.bio_document_number_last4,
      bio_document_uploaded_at: args.data.bio_document_uploaded_at,
      bio_document_full_name: args.data.bio_document_full_name ?? null,
      bio_document_date_of_birth: args.data.bio_document_date_of_birth ?? null,
      bio_document_sex: args.data.bio_document_sex ?? null,
      bio_document_nationality: args.data.bio_document_nationality ?? null,
      bio_document_issuer: args.data.bio_document_issuer ?? null,
      bio_document_issue_date: args.data.bio_document_issue_date ?? null,
      bio_document_expiry_date: args.data.bio_document_expiry_date ?? null,
      bio_document_mrz_hash: args.data.bio_document_mrz_hash ?? null,
      bio_document_address: args.data.bio_document_address ?? null,
    }));
    const res = createRes();

    await postBioDocument(
      {
        user: { id: "user-1" },
        body: {
          bio_document_urls: ["https://cdn.example.com/front.jpg"],
          bio_document_number: "G12345678",
        },
      } as unknown as Request,
      res as unknown as Response,
    );

    expect(res.statusCode).toBe(200);
    expect(prismaMock.userProfile.update).toHaveBeenCalledTimes(1);
  });
});
