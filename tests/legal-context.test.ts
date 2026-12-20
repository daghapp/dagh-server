import { describe, it, expect } from "vitest";
import { classifyLegalContext } from "../src/modules/content-moderation/legal-context.js";

describe("legal-context screening", () => {
  it("ignores ordinary text", () => {
    const result = classifyLegalContext("Great meetup in Accra yesterday!");
    expect(result.risk).toBe("NONE");
    expect(result.labels).toEqual([]);
  });

  it("labels a statutory mention without treating it as a claim", () => {
    const result = classifyLegalContext("I am reading the Land Act this week.");
    expect(result.risk).toBe("INFO");
    expect(result.labels).toContain("LEGAL_CONTEXT_LAND_ACT_1036");
    expect(result.labels).not.toContain("LEGAL_REVIEW_REQUIRED");
  });

  it("routes an assertive land claim to review", () => {
    const result = classifyLegalContext(
      "The Land Act guarantees your title certificate is valid after 6 months.",
    );
    expect(result.risk).toBe("REVIEW");
    expect(result.labels).toContain("LEGAL_CONTEXT_LAND_ACT_1036");
    expect(result.labels).toContain("LEGAL_REVIEW_REQUIRED");
    expect(result.reasons).toContain("ASSERTIVE_LEGAL_CLAIM");
  });

  it("routes a rent-advance claim to review", () => {
    const result = classifyLegalContext(
      "A landlord can legally demand 12 months advance rent under the Rent Act.",
    );
    expect(result.risk).toBe("REVIEW");
    expect(result.labels).toContain("LEGAL_CONTEXT_RENT_ACT_220");
    expect(result.labels).toContain("LEGAL_REVIEW_REQUIRED");
  });
});
