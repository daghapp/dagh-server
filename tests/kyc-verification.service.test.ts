import { beforeEach, describe, expect, it, vi } from "vitest";

const userProfileFindUnique = vi.fn();
const profileVerificationFindUnique = vi.fn();
const identityVerificationFindUnique = vi.fn();
const userCardLinkFindMany = vi.fn();

vi.mock("../src/config/index.js", () => ({
  prisma: {
    userProfile: { findUnique: userProfileFindUnique },
    profileVerification: { findUnique: profileVerificationFindUnique },
    identityVerification: { findUnique: identityVerificationFindUnique },
    userCardLink: { findMany: userCardLinkFindMany },
  },
}));

const { getKYCVerificationState } = await import("../src/services/kyc-verification.service.js");

beforeEach(() => {
  userProfileFindUnique.mockReset().mockResolvedValue(null);
  profileVerificationFindUnique.mockReset().mockResolvedValue(null);
  identityVerificationFindUnique.mockReset().mockResolvedValue(null);
  userCardLinkFindMany.mockReset().mockResolvedValue([]);
});

describe("dating KYC state", () => {
  it("accepts an approved, linked vault card even without profile KYC rows", async () => {
    userCardLinkFindMany.mockResolvedValue([
      {
        card: {
          id: "card-1",
          cardCode: "CRD-000001",
          status: "APPROVED",
          gender: "FEMALE",
          isGenderLocked: true,
          expiryDate: null,
        },
      },
    ]);

    const verdict = await getKYCVerificationState("user-1");

    expect(verdict.verified).toBe(true);
    expect(verdict.profileExists).toBe(false);
    expect(verdict.currentStep).toBeNull();
    expect(verdict.completedSteps).toHaveLength(3);
  });

  it("queries only approved unexpired cards for the user", async () => {
    userCardLinkFindMany.mockResolvedValue([
      {
        card: {
          id: "card-1",
          cardCode: "CRD-000001",
          status: "APPROVED",
          gender: "FEMALE",
          isGenderLocked: true,
          expiryDate: new Date(Date.now() + 86_400_000),
        },
      },
    ]);

    await getKYCVerificationState("user-1");

    const where = userCardLinkFindMany.mock.calls[0][0].where;
    const orderBy = userCardLinkFindMany.mock.calls[0][0].orderBy;
    const take = userCardLinkFindMany.mock.calls[0][0].take;
    expect(where.userId).toBe("user-1");
    expect(where.card.status).toBe("APPROVED");
    expect(where.card.OR).toEqual([{ expiryDate: null }, { expiryDate: { gt: expect.any(Date) } }]);
    expect(orderBy).toEqual({ linkedAt: "desc" });
    expect(take).toBe(1);
  });

  it("rejects an unapproved or expired card with no completed profile KYC", async () => {
    userCardLinkFindMany.mockResolvedValue([]);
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
