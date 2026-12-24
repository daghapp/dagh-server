import { describe, expect, it } from "vitest";
import { postBioDocumentSchema } from "../src/validator/profile-bio-document-validator.js";
import { submitIdentityIdSchema } from "../src/validator/identity-verification-validator.js";
import { submitCardSchema } from "../src/validator/verification-vault-validator.js";

describe("extracted ID document validators", () => {
  it("accepts extracted metadata on the profile KYC payload", () => {
    const parsed = postBioDocumentSchema.parse({
      bio_document_urls: ["https://cdn.example.com/front.jpg"],
      bio_document_type: "GHANA_CARD",
      bio_document_number: "GHA-123456789-0",
      bio_document_full_name: "Ama Mensah",
      bio_document_date_of_birth: "1995-04-12",
      bio_document_sex: "F",
      bio_document_nationality: "Ghanaian",
      bio_document_issuer: "National Identification Authority",
      bio_document_issue_date: "2022-01-01",
      bio_document_expiry_date: "2032-01-01",
      bio_document_mrz: "IDGHA1234567890<<<<<<<<<<<<<<<",
      bio_document_address: "Accra, Ghana",
    });

    expect(parsed.bio_document_full_name).toBe("Ama Mensah");
    expect(parsed.bio_document_date_of_birth).toBeInstanceOf(Date);
    expect(parsed.bio_document_expiry_date).toBeInstanceOf(Date);
    expect(parsed.bio_document_mrz).toContain("IDGHA");
  });

  it("rejects an invalid extracted date", () => {
    expect(() =>
      postBioDocumentSchema.parse({
        bio_document_urls: ["https://cdn.example.com/front.jpg"],
        bio_document_number: "G12345678",
        bio_document_expiry_date: "not-a-date",
      }),
    ).toThrow();
  });

  it("accepts extracted metadata on the identity pipeline payload", () => {
    const parsed = submitIdentityIdSchema.parse({
      type: "PASSPORT",
      number: "G-12345678",
      frontUrl: "https://cdn.example.com/front.jpg",
      fullName: "Ama Mensah",
      dateOfBirth: "1995-04-12",
      nationality: "Ghanaian",
      mrz: "P<GHA...",
    });
    expect(parsed.fullName).toBe("Ama Mensah");
    expect(parsed.dateOfBirth).toBeInstanceOf(Date);
  });

  it("accepts extracted metadata and issuer on the card vault payload", () => {
    const parsed = submitCardSchema.parse({
      docType: "PASSPORT",
      issuer: "Ghana Immigration",
      country: "GH",
      docNumber: "G-12345678",
      expiryDate: "2030-05-01",
      storageKeyFront: "uploads/front",
      fullName: "Ama Mensah",
      dateOfBirth: "1995-04-12",
      sex: "F",
      nationality: "Ghanaian",
      issueDate: "2020-05-01",
      mrz: "P<GHA...",
      address: "Accra, Ghana",
    });
    expect(parsed.issuer).toBe("Ghana Immigration");
    expect(parsed.expiryDate).toBeInstanceOf(Date);
    expect(parsed.fullName).toBe("Ama Mensah");
  });

  it("strips unrecognized extracted payload keys", () => {
    const parsed = postBioDocumentSchema.parse({
      bio_document_urls: ["https://cdn.example.com/front.jpg"],
      bio_document_number: "G12345678",
      someUnsupportedField: "ignored",
    });
    expect(parsed).not.toHaveProperty("someUnsupportedField");
  });
});
