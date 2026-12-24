import { beforeEach, describe, expect, it, vi } from "vitest";

const userProfileFindUnique = vi.fn();
const profileVerificationFindUnique = vi.fn();
const userCardLinkFindFirst = vi.fn();

vi.mock("../src/config/index.js", () => ({
  prisma: {
    userProfile: { findUnique: userProfileFindUnique },
    profileVerification: { findUnique: profileVerificationFindUnique },
    userCardLink: { findFirst: userCardLinkFindFirst },
  },
}));

const { getKYCVerificationState } = await import("../src/services/kyc-verification.service.js");

beforeEach(() => {
  userProfileFindUnique.mockReset().mockResolvedValue(null);
  profileVerificationFindUnique.mockReset().mockResolvedValue(null);
  userCardLinkFindFirst.mockReset().mockResolvedValue(null);
});

describe("dating KYC state", () => {
  it("accepts an approved, linked vault card even without profile KYC rows", async () => {
    userCardLinkFindFirst.mockResolvedValue({ id: "link-1" });

    const verdict = await getKYCVerificationState("user-1");

    expect(verdict.verified).toBe(true);
    expect(verdict.profileExists).toBe(false);
    expect(verdict.currentStep).toBeNull();
    expect(verdict.completedSteps).toHaveLength(3);
  });

  it("queries only approved unexpired cards for the user", async () => {
    await getKYCVerificationState("user-1");

    const where = userCardLinkFindFirst.mock.calls[0][0].where;
    expect(where.userId).toBe("user-1");
    expect(where.card.status).toBe("APPROVED");
    expect(where.card.OR).toEqual([{ expiryDate: null }, { expiryDate: { gt: expect.any(Date) } }]);
  });

  it("rejects an unapproved or expired card with no completed profile KYC", async () => {
    userCardLinkFindFirst.mockResolvedValue(null);
    userProfileFindUnique.mockResolvedValue({ id: "profile-1" });

    const verdict = await getKYCVerificationState("user-1");

    expect(verdict.verified).toBe(false);
    expect(verdict.currentStep).toBe("PHONE_NUMBER_VERIFICATION");
  });

  it("still accepts a fully completed ProfileVerification", async () => {
    userProfileFindUnique.mockResolvedValue({ id: "profile-1" });
    profileVerificationFindUnique.mockResolvedValue({
      phone_number_verified: true,
      bio_profile_verification: true,
      document_verification: true,
      validationStep: "DOCUMENT_VERIFICATION",
    });

    const verdict = await getKYCVerificationState("user-1");

    expect(verdict.verified).toBe(true);
    expect(verdict.completedSteps).toHaveLength(3);
  });
});
