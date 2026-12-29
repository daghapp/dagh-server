import { describe, it, expect, vi, beforeEach } from "vitest";

const findIdentity = vi.fn();
const findLinks = vi.fn();
const findUserProfile = vi.fn();
const findProfileVerification = vi.fn();

vi.mock("../src/config/index.js", () => ({
  prisma: {
    userProfile: { findUnique: findUserProfile },
    profileVerification: { findUnique: findProfileVerification },
    identityVerification: { findUnique: findIdentity },
    userCardLink: { findMany: findLinks },
  },
}));

const { getMembershipStatus } = await import("../src/services/membership-access.service.js");

const future = new Date(Date.now() + 86_400_000);
const past = new Date(Date.now() - 86_400_000);

function card(overrides: Record<string, unknown> = {}) {
  return {
    id: "card-1",
    cardCode: "CRD-000001",
    status: "APPROVED",
    gender: "FEMALE",
    isGenderLocked: true,
    expiryDate: future,
    ...overrides,
  };
}

beforeEach(() => {
  findUserProfile.mockReset().mockResolvedValue(null);
  findProfileVerification.mockReset().mockResolvedValue(null);
  findIdentity.mockReset().mockResolvedValue(null);
  findLinks.mockReset().mockResolvedValue([]);
});

describe("membership status", () => {
  it("accepts the legacy approved identity verification", async () => {
    findIdentity.mockResolvedValue({ status: "APPROVED" });
    const status = await getMembershipStatus("user-1");
    expect(status.canPublish).toBe(true);
    expect(status.reason).toBe("VERIFIED");
  });

  it("accepts an approved unexpired vault card even with no unlocks", async () => {
    findLinks.mockResolvedValue([{ card: card() }]);
    const status = await getMembershipStatus("user-1");
    expect(status.canPublish).toBe(true);
    expect(status.card?.cardCode).toBe("CRD-000001");
  });

  it("rejects an expired card", async () => {
    findLinks.mockResolvedValue([{ card: card({ expiryDate: past }) }]);
    const status = await getMembershipStatus("user-1");
    expect(status.canPublish).toBe(false);
    expect(status.reason).toBe("CARD_EXPIRED");
  });

  it("reports a pending card distinctly from no identity", async () => {
    findLinks.mockResolvedValue([{ card: card({ status: "PENDING_REVIEW" }) }]);
    const pending = await getMembershipStatus("user-1");
    expect(pending.reason).toBe("CARD_PENDING");

    findLinks.mockResolvedValue([]);
    const none = await getMembershipStatus("user-1");
    expect(none.reason).toBe("NO_IDENTITY");
  });
});
