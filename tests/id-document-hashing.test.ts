import { describe, expect, it } from "vitest";
import {
  canonicalDocumentText,
  computeDocFingerprint,
  hashDocNumber,
  hashDocumentText,
  last4DocNumber,
  normalizeDocNumber,
} from "../src/helpers/document-identity.js";

describe("document identity helpers", () => {
  it("normalizes document numbers by case and separators", () => {
    expect(normalizeDocNumber(" g-123 456 ")).toBe("G123456");
    expect(hashDocNumber("g-123 456")).toBe(hashDocNumber("G123456"));
    expect(hashDocNumber("G123456")).not.toBe(hashDocNumber("G123457"));
  });

  it("returns a stored-safe last four", () => {
    expect(last4DocNumber("G-123 456")).toBe("3456");
    expect(last4DocNumber("  ")).toBeNull();
  });

  it("canonicalizes and hashes extracted text such as MRZ", () => {
    expect(canonicalDocumentText("  Ghana   Passport ")).toBe("GHANA PASSPORT");
    expect(hashDocumentText("P<GHA\nNAME")).toBe(hashDocumentText("p<gha name"));
    expect(hashDocumentText("P<GHA NAME")).not.toBe("P<GHA NAME");
  });

  it("fingerprints documents consistently across case and spacing", () => {
    const base = {
      issuer: "Ghana Immigration",
      country: "GH",
      docType: "PASSPORT",
      docNumber: "G-123 456",
      expiryDate: new Date("2030-05-01T00:00:00Z"),
    };
    expect(
      computeDocFingerprint({
        ...base,
        issuer: "  ghana   immigration ",
        country: "gh",
        docType: "passport",
        docNumber: "g123456",
      }),
    ).toBe(computeDocFingerprint(base));
    expect(
      computeDocFingerprint({ ...base, expiryDate: new Date("2031-05-01T00:00:00Z") }),
    ).not.toBe(computeDocFingerprint(base));
  });
});
