import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  profileVerification: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  },
  userProfile: {
    findUnique: vi.fn(),
  },
  adminActivityLog: {
    create: vi.fn(),
    findMany: vi.fn(),
  },
  datingApplication: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
  },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/config/prisma.js", () => ({ prisma: prismaMock }));

const { buildVerificationPacket, computeQueueStatus } =
  await import("../src/helpers/verification-packet.js");
const {
  buildSignedVerificationMediaUrl,
  createVerificationMediaToken,
  verifyVerificationMediaToken,
} = await import("../src/helpers/verification-media.js");
const {
  decideVerification,
  resolveDecisionReason,
  listProfileVerificationsQueue,
  decideSection,
  getProfileVerificationQueueSummary,
} = await import("../src/modules/profile-management/admin-verification.service.js");
const { AdminProfileController } =
  await import("../src/modules/profile-management/admin-profile.controller.js");

function baseProfile() {
  return {
    id: "profile-1",
    userId: "user-1",
    bio_profile_image_url: "https://res.cloudinary.com/demo/selfie.jpg",
    bio_profile_image_uploaded_at: new Date("2026-12-01T10:00:00Z"),
    bio_document_urls: [
      "https://res.cloudinary.com/demo/front.jpg",
      "https://res.cloudinary.com/demo/back.jpg",
    ],
    bio_document_type: "GHANA_CARD",
    bio_document_number_last4: "7890",
    bio_document_uploaded_at: new Date("2026-12-01T10:05:00Z"),
    bio_document_full_name: "Ama Mensah",
    bio_document_date_of_birth: new Date("1995-04-12T00:00:00Z"),
    bio_document_sex: "F",
    bio_document_nationality: "Ghanaian",
    bio_document_issuer: "National Identification Authority",
    bio_document_issue_date: new Date("2022-01-01T00:00:00Z"),
    bio_document_expiry_date: new Date("2032-01-01T00:00:00Z"),
    bio_document_address: "Accra, Ghana",
    user: {
      id: "user-1",
      fullName: "Ama Mensah",
      email: "ama@example.com",
      phoneNumber: "+233501234567",
      dateOfBirth: new Date("1995-04-12T00:00:00Z"),
      gender: "FEMALE",
      accountType: "USER",
      accountStatus: "ACTIVE",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    },
  };
}

function baseVerification(overrides: Record<string, unknown> = {}) {
  return {
    id: "verification-1",
    userProfileId: "profile-1",
    isVerified: false,
    phone_number_verified: true,
    ip_address_verification: false,
    bio_profile_verification: false,
    document_verification: false,
    validationStep: "PROFILE_IMAGE_VERIFICATION",
    verification_message: null,
    bioDataStatus: "PENDING",
    faceStatus: "PENDING",
    documentStatus: "PENDING",
    bioDataRejectionCode: null,
    faceRejectionCode: null,
    documentRejectionCode: null,
    bioDataRejectionReason: null,
    faceRejectionReason: null,
    documentRejectionReason: null,
    ocrConfidence: 0.94,
    faceMatchScore: 0.91,
    livenessStatus: "PASSED",
    livenessScore: 0.96,
    faceMatchManualOverride: false,
    createdAt: new Date("2026-12-01T10:06:00Z"),
    lastUpdatedAt: new Date("2026-12-01T10:06:00Z"),
    userProfile: baseProfile(),
    ...overrides,
  };
}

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
    setHeader: vi.fn(),
    set: vi.fn(),
    send: vi.fn(function (this: any, body: any) {
      this.body = body;
      return this;
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.adminActivityLog.create.mockResolvedValue({ id: "audit-1" });
  prismaMock.adminActivityLog.findMany.mockResolvedValue([]);
  prismaMock.datingApplication.findUnique.mockResolvedValue(null);
  prismaMock.datingApplication.upsert.mockResolvedValue({});
  prismaMock.userProfile.findUnique.mockResolvedValue({
    id: "profile-1",
    userId: "user-1",
  });
});

describe("verification packet", () => {
  it("exposes OCR, biometric, risk strip and profile-vs-document diffs without leaking raw URLs or numbers", () => {
    const profile = baseProfile();
    const verification = baseVerification();
    const media = {
      selfieUrl: "https://api.example.com/signed/selfie",
      cardFrontUrl: "https://api.example.com/signed/front",
      cardBackUrl: "https://api.example.com/signed/back",
      expiresAt: "2026-12-24T12:05:00.000Z",
    };

    const packet = buildVerificationPacket({
      user: profile.user,
      profile,
      verification,
      media,
    });

    expect(packet.queueStatus).toBe("PENDING_REVIEW");
    expect(packet.extractedDocumentData).toEqual(
      expect.objectContaining({
        documentType: "GHANA_CARD",
        documentNumber: "•••• 7890",
        fullName: "Ama Mensah",
        dateOfBirth: "1995-04-12",
        expiryDate: "2032-01-01",
        sex: "F",
        ocrConfidence: 0.94,
      }),
    );
    expect(packet.biometricCheck).toEqual(
      expect.objectContaining({
        selfieUrl: media.selfieUrl,
        matchScore: 0.91,
        livenessStatus: "PASSED",
      }),
    );
    expect(packet.biometricCheck).toHaveProperty("cardPortraitUrl");
    expect(packet.riskAndCompleteness).toEqual(
      expect.objectContaining({
        phoneVerified: true,
        selfiePresent: true,
        frontPresent: true,
        backPresent: true,
        ocrConfidence: 0.94,
        faceMatchScore: 0.91,
      }),
    );
    expect(packet.fieldDiffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: "fullName", status: "MATCH" }),
        expect.objectContaining({ field: "dateOfBirth", status: "MATCH" }),
        expect.objectContaining({ field: "expiryDate", status: "VALID" }),
      ]),
    );
    expect(packet.documentInspector).toEqual(
      expect.objectContaining({
        selfieUrl: media.selfieUrl,
        cardFrontUrl: media.cardFrontUrl,
        cardBackUrl: media.cardBackUrl,
      }),
    );

    const serialized = JSON.stringify(packet);
    expect(serialized).not.toContain("https://res.cloudinary.com/demo/front.jpg");
    expect(serialized).not.toContain("GHA-728926347-5");
  });

  it("maps queue states to Pending Review, Needs Re-upload, Approved and Rejected", () => {
    expect(computeQueueStatus(baseVerification())).toBe("PENDING_REVIEW");
    expect(
      computeQueueStatus(
        baseVerification({ faceStatus: "REJECTED", faceRejectionCode: "BLURRY_ID" }),
      ),
    ).toBe("NEEDS_REUPLOAD");
    expect(
      computeQueueStatus(
        baseVerification({ faceStatus: "REJECTED", faceRejectionCode: "NAME_MISMATCH" }),
      ),
    ).toBe("REJECTED");
    expect(
      computeQueueStatus(
        baseVerification({
          isVerified: true,
          bioDataStatus: "APPROVED",
          faceStatus: "APPROVED",
          documentStatus: "APPROVED",
        }),
      ),
    ).toBe("APPROVED");
  });
});

describe("rejection reason code validation", () => {
  it("requires a structured reason code for rejections", () => {
    expect(() =>
      resolveDecisionReason({ action: "REJECT" }, "REJECTED", { requireReasonCode: true }),
    ).toThrowError(/structured rejection reason code/i);

    expect(() =>
      resolveDecisionReason({ reason: "looks fake" }, "REJECTED", {
        requireReasonCode: true,
      }),
    ).toThrowError(/Unknown rejection reason code/i);
  });

  it("normalizes aliases and keeps the optional note separate", () => {
    const resolved = resolveDecisionReason(
      { reason: "blurry document", note: "Front is out of focus" },
      "REJECTED",
      { requireReasonCode: true },
    );
    expect(resolved).toEqual({
      reasonCode: "BLURRY_ID",
      note: "Front is out of focus",
    });
  });
});

describe("admin verification decisions", () => {
  it("validates queue filters and exposes counts and signed media URLs", async () => {
    const pending = baseVerification();
    const needsReupload = baseVerification({
      id: "verification-2",
      userProfileId: "profile-2",
      userProfile: { ...baseProfile(), id: "profile-2", userId: "user-2" },
      documentStatus: "REJECTED",
      documentRejectionCode: "BLURRY_ID",
    });
    prismaMock.profileVerification.findMany.mockResolvedValue([pending, needsReupload]);

    const queue = await listProfileVerificationsQueue({
      status: "NEEDS_REUPLOAD",
      actorId: "admin-1",
    });

    expect(queue.total).toBe(1);
    expect(queue.rows[0].id).toBe("verification-2");
    expect(queue.counts).toEqual(
      expect.objectContaining({
        pending_review: 1,
        needs_reupload: 1,
        approved: 0,
        rejected: 0,
        total: 2,
      }),
    );
    expect(queue.rows[0].faceScanUrl).toContain("/media/selfie?token=");
    expect(JSON.stringify(queue)).not.toContain("https://res.cloudinary.com/demo/front.jpg");
  });

  it("rejects an invalid rejection code before saving", async () => {
    await expect(
      decideVerification({
        verificationId: "verification-1",
        adminId: "admin-1",
        decision: { section: "DOCUMENT", action: "REJECT", reasonCode: "NOPE" },
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "INVALID_REJECTION_REASON_CODE",
    });
    expect(prismaMock.profileVerification.update).not.toHaveBeenCalled();
  });

  it("records structured rejection, mirrors reviewer fields, syncs status and writes audit", async () => {
    const verification = baseVerification({
      bio_profile_verification: true,
      faceStatus: "APPROVED",
      validationStep: "DOCUMENT_VERIFICATION",
    });
    prismaMock.profileVerification.findUnique.mockResolvedValue(verification);
    prismaMock.profileVerification.update.mockImplementation(async ({ data }: any) => ({
      ...verification,
      ...data,
    }));

    const result = await decideVerification({
      verificationId: "verification-1",
      adminId: "admin-1",
      decision: {
        section: "DOCUMENT",
        action: "REJECT",
        reasonCode: "EXPIRED_CARD",
        note: "Expiry was 2020-01-01",
      },
    });

    const update = prismaMock.profileVerification.update.mock.calls[0][0].data;
    expect(update).toEqual(
      expect.objectContaining({
        documentStatus: "REJECTED",
        documentRejectionCode: "EXPIRED_CARD",
        documentRejectionReason: "Expiry was 2020-01-01",
        documentRejectedBy: "admin-1",
        document_verification: false,
        isVerified: false,
      }),
    );
    expect(update.documentRejectedAt).toBeInstanceOf(Date);
    expect(update.validationStep).toBe("DOCUMENT_VERIFICATION");
    expect(result.packet.queueStatus).toBe("NEEDS_REUPLOAD");

    expect(prismaMock.adminActivityLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorId: "admin-1",
          entityType: "PROFILE_VERIFICATION",
          entityId: "user-1",
          action: "DOCUMENT_REJECTED",
          metadata: expect.objectContaining({
            reviewerId: "admin-1",
            previousStatus: "PENDING",
            newStatus: "REJECTED",
            reasonCode: "EXPIRED_CARD",
            note: "Expiry was 2020-01-01",
            timestamp: expect.any(String),
          }),
        }),
      }),
    );
  });

  it("approves a section, sets approver mirror fields and clears rejection metadata", async () => {
    const verification = baseVerification({
      faceStatus: "REJECTED",
      faceRejectionCode: "SELFIE_MISMATCH",
      faceRejectionReason: "old reason",
      faceRejectedBy: "admin-old",
    });
    prismaMock.profileVerification.findUnique.mockResolvedValue(verification);
    prismaMock.profileVerification.update.mockImplementation(async ({ data }: any) => ({
      ...verification,
      ...data,
    }));

    const updated = await decideSection({
      verificationId: "verification-1",
      adminId: "admin-2",
      section: "FACE",
      action: "APPROVED",
      reasonCode: null,
      note: "manual check ok",
      manualOverride: true,
      requireReasonCode: true,
    });

    expect(updated).toEqual(
      expect.objectContaining({
        faceStatus: "APPROVED",
        faceApprovedBy: "admin-2",
        faceRejectionCode: null,
        faceRejectionReason: null,
        bio_profile_verification: true,
      }),
    );
    expect(updated.faceMatchManualOverride).toBe(true);
    expect(
      prismaMock.profileVerification.update.mock.calls[0][0].data.faceApprovedAt,
    ).toBeInstanceOf(Date);
    expect(prismaMock.adminActivityLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "FACE_MANUAL_OVERRIDE" }),
      }),
    );
  });

  it("blocks batch approve when evidence is incomplete", async () => {
    const incomplete = baseVerification({
      userProfile: {
        ...baseProfile(),
        bio_document_urls: ["https://res.cloudinary.com/demo/front.jpg"],
      },
    });
    prismaMock.profileVerification.findUnique.mockResolvedValue(incomplete);

    await expect(
      decideVerification({
        verificationId: "verification-1",
        adminId: "admin-1",
        decision: { section: "ALL", action: "APPROVE" },
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "VERIFICATION_INCOMPLETE",
      details: expect.objectContaining({ missing: ["DOCUMENT_BACK"] }),
    });
    expect(prismaMock.profileVerification.update).not.toHaveBeenCalled();
  });

  it("batch approves all sections when checks pass and syncs dating application", async () => {
    const verification = baseVerification();
    prismaMock.profileVerification.findUnique.mockResolvedValue(verification);
    prismaMock.profileVerification.update.mockImplementation(async ({ data }: any) => ({
      ...verification,
      ...data,
    }));

    const result = await decideVerification({
      verificationId: "verification-1",
      adminId: "admin-1",
      decision: { section: "ALL", action: "APPROVE", note: "All good" },
    });

    const update = prismaMock.profileVerification.update.mock.calls[0][0].data;
    expect(update).toEqual(
      expect.objectContaining({
        isVerified: true,
        phone_number_verified: true,
        bio_profile_verification: true,
        document_verification: true,
        bioDataStatus: "APPROVED",
        faceStatus: "APPROVED",
        documentStatus: "APPROVED",
        validationStep: "DOCUMENT_VERIFICATION",
        bioDataApprovedBy: "admin-1",
        faceApprovedBy: "admin-1",
        documentApprovedBy: "admin-1",
      }),
    );
    expect(result.packet.queueStatus).toBe("APPROVED");
    expect(prismaMock.datingApplication.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "user-1" },
        create: expect.objectContaining({ status: "APPROVED", reviewerId: "admin-1" }),
      }),
    );
    expect(prismaMock.adminActivityLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "ALL_APPROVED",
          metadata: expect.objectContaining({
            previousStatus: "PENDING_REVIEW",
            newStatus: "APPROVED",
          }),
        }),
      }),
    );
  });

  it("returns queue summary badge counts", async () => {
    prismaMock.profileVerification.findMany.mockResolvedValue([
      baseVerification(),
      baseVerification({
        isVerified: true,
        bioDataStatus: "APPROVED",
        faceStatus: "APPROVED",
        documentStatus: "APPROVED",
      }),
      baseVerification({ faceStatus: "REJECTED", faceRejectionCode: "NAME_MISMATCH" }),
    ]);
    const summary = await getProfileVerificationQueueSummary();
    expect(summary).toEqual(
      expect.objectContaining({
        pending_review: 1,
        approved: 1,
        rejected: 1,
        needs_reupload: 0,
        total: 3,
      }),
    );
  });
});

describe("signed verification media", () => {
  it("signs a short-lived, scope-bound URL that round-trips and rejects tampering", () => {
    const signed = buildSignedVerificationMediaUrl({
      verificationId: "verification-1",
      side: "front",
      actorId: "admin-1",
      expiresInSeconds: 300,
    });
    expect(signed.url).toContain("/profile-verifications/verification-1/media/front?token=");
    const token = new URL(signed.url).searchParams.get("token");
    const payload = verifyVerificationMediaToken(token);
    expect(payload).toEqual(
      expect.objectContaining({
        verificationId: "verification-1",
        side: "front",
        actorId: "admin-1",
      }),
    );
    expect(verifyVerificationMediaToken(`${token}tampered`)).toBeNull();
  });

  it("rejects an expired media token", () => {
    const expired = createVerificationMediaToken({
      verificationId: "verification-1",
      side: "selfie",
      expiresInSeconds: -10,
    });
    expect(verifyVerificationMediaToken(expired.token)).toBeNull();
  });

  it("returns 401 when the signed media token is missing", async () => {
    const res = createRes();
    await new AdminProfileController().getVerificationMedia(
      { params: { id: "verification-1", side: "selfie" }, query: {} } as unknown as Request,
      res as unknown as Response,
    );
    expect(res.statusCode).toBe(401);
    expect(res.body.error.code).toBe("MEDIA_TOKEN_INVALID");
  });
});
