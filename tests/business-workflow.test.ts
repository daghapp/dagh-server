import { beforeEach, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";

process.env.HANDOFF_TOKEN_SECRET = "test-handoff-secret";

const prismaMock = {
  user: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
  },
  authHandoffToken: { create: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  businessProfile: { upsert: vi.fn() },
  propertyListing: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  payment: { findUnique: vi.fn() },
  listingSearchRequest: { create: vi.fn(), findUnique: vi.fn() },
  adminActivityLog: { create: vi.fn() },
  businessInquiry: {
    create: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  },
  businessInquiryMessage: { create: vi.fn(), findMany: vi.fn() },
  inquiryAuditLog: { create: vi.fn() },
  notificationOutbox: { upsert: vi.fn() },
  conversation: { create: vi.fn() },
  listingReview: { upsert: vi.fn(), findMany: vi.fn(), count: vi.fn() },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/config/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../src/helpers/jwt.js", () => ({
  generateAccessToken: vi.fn(() => "business-session-token"),
}));

const handoff = await import("../src/modules/business/handoff.service.js");
const business = await import("../src/modules/business/business.service.js");
const inquiry = await import("../src/modules/business/inquiry.service.js");

const SQUARE = {
  type: "Polygon",
  coordinates: [
    [
      [-0.2, 5.6],
      [-0.1, 5.6],
      [-0.1, 5.7],
      [-0.2, 5.7],
      [-0.2, 5.6],
    ],
  ],
};

const OVERLAPPING = {
  type: "Polygon",
  coordinates: [
    [
      [-0.15, 5.65],
      [-0.05, 5.65],
      [-0.05, 5.75],
      [-0.15, 5.75],
      [-0.15, 5.65],
    ],
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.adminActivityLog.create.mockResolvedValue({ id: "audit-1" });
  prismaMock.listingSearchRequest.create.mockResolvedValue({ id: "sr-1" });
  prismaMock.notificationOutbox.upsert.mockResolvedValue({ id: "outbox-1" });
  prismaMock.inquiryAuditLog.create.mockResolvedValue({ id: "ia-1" });
  prismaMock.user.findFirst.mockResolvedValue({ id: "sdr-1" });
});

describe("apply-to-list handoff auth", () => {
  it("issues a short-lived scoped token carrying only account + intent", async () => {
    prismaMock.authHandoffToken.create.mockImplementation(async ({ data }) => ({
      id: "tok-1",
      ...data,
    }));
    const user = { id: "user-1", email: "member@example.com", accountType: "USER" };

    const result = await handoff.issueApplyToListHandoff(user, {
      intent: "APPLY_TO_LIST",
      searchHistory: [{ query: "secret search" }],
      savedListings: ["l1"],
    } as never);

    const decoded = jwt.decode(result.handoffToken) as Record<string, unknown>;
    expect(decoded.accountId).toBe("user-1");
    expect(decoded.sub).toBe("user-1");
    expect(decoded.intent).toBe("APPLY_TO_LIST");
    expect(decoded.scope).toBe("apply-to-list");
    expect(decoded.kind).toBe("apply_to_list_handoff");
    expect(typeof decoded.jti).toBe("string");
    expect((decoded.jti as string).length).toBeGreaterThan(0);
    expect((decoded.exp as number) - (decoded.iat as number)).toBeLessThanOrEqual(3600);
    expect(decoded.searchHistory).toBeUndefined();
    expect(decoded.savedListings).toBeUndefined();
    expect(decoded.email).toBeUndefined();
    expect(result.scope).toBe("apply-to-list");
    expect(result.expiresInSeconds).toBeLessThanOrEqual(3600);
    // The persisted row makes the token single-use.
    expect(prismaMock.authHandoffToken.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "user-1",
          scope: "apply-to-list",
        }),
      }),
    );
  });

  it("exchanges the token once, links the owner/business profile and returns a session", async () => {
    prismaMock.authHandoffToken.create.mockImplementation(async ({ data }) => ({
      id: "tok-1",
      ...data,
      usedAt: null,
    }));
    const created = await handoff.issueApplyToListHandoff(
      { id: "user-1", email: "owner@example.com", accountType: "USER" },
      { accountRole: "BUSINESS" },
    );
    const decoded = jwt.decode(created.handoffToken) as { jti: string };
    const row = {
      id: "tok-1",
      jti: decoded.jti,
      userId: "user-1",
      intent: "APPLY_TO_LIST",
      scope: "apply-to-list",
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
    };
    prismaMock.authHandoffToken.findUnique.mockResolvedValue(row);
    prismaMock.authHandoffToken.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.user.findUnique.mockResolvedValue({
      id: "user-1",
      email: "owner@example.com",
      fullName: "Ama Owner",
      accountType: "USER",
      phoneNumber: "+233201234567",
      isDeleted: false,
    });
    prismaMock.businessProfile.upsert.mockResolvedValue({
      id: "bp-1",
      ownerUserId: "user-1",
      accountRole: "BUSINESS",
      kycStatus: "NOT_STARTED",
    });
    prismaMock.user.update.mockResolvedValue({
      id: "user-1",
      email: "owner@example.com",
      accountRole: "BUSINESS",
      kycStatus: "NOT_STARTED",
    });

    const result = await handoff.exchangeHandoffToken(created.handoffToken, {
      businessName: "Ama Estates",
      region: "Greater Accra",
    });

    expect(result.linked).toBe(true);
    expect(result.accessToken).toBe("business-session-token");
    expect(result.profile.id).toBe("bp-1");
    expect(prismaMock.authHandoffToken.updateMany).toHaveBeenCalledWith({
      where: { jti: decoded.jti, usedAt: null },
      data: expect.objectContaining({ usedAt: expect.any(Date) }),
    });
    expect(prismaMock.businessProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ownerUserId: "user-1" },
        create: expect.objectContaining({
          ownerUserId: "user-1",
          businessName: "Ama Estates",
          accountRole: "BUSINESS",
        }),
      }),
    );
    expect(prismaMock.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { accountRole: "BUSINESS" } }),
    );
  });

  it("rejects a replayed handoff token", async () => {
    prismaMock.authHandoffToken.create.mockResolvedValue({ id: "t1" });
    const created = await handoff.issueApplyToListHandoff(
      { id: "user-1", email: "owner@example.com" },
      {},
    );
    prismaMock.authHandoffToken.findUnique.mockResolvedValue({
      id: "t1",
      userId: "user-1",
      intent: "APPLY_TO_LIST",
      scope: "apply-to-list",
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: new Date(),
    });

    await expect(handoff.exchangeHandoffToken(created.handoffToken)).rejects.toMatchObject({
      statusCode: 401,
      code: "HANDOFF_TOKEN_EXPIRED_OR_USED",
    });
  });
});

describe("Business listing gate, Rent Act, NLP and PostGIS", () => {
  it("requires KYC VERIFIED", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: "owner-1",
      accountRole: "BUSINESS",
      kycStatus: "PENDING",
      businessProfile: null,
    });

    await expect(
      business.createBusinessListing("owner-1", {
        title: "Land",
        description: "Good land",
        priceGhs: 1000,
        region: "Greater Accra",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "KYC_NOT_VERIFIED" });
    expect(prismaMock.propertyListing.create).not.toHaveBeenCalled();
  });

  it("requires PROPERTY_OWNER or BUSINESS role", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: "owner-1",
      accountRole: "CLIENT",
      kycStatus: "VERIFIED",
      businessProfile: null,
    });

    await expect(
      business.createBusinessListing("owner-1", {
        title: "Land",
        description: "Good land",
        priceGhs: 1000,
        region: "Greater Accra",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "ACCOUNT_ROLE_NOT_ALLOWED" });
  });

  it("enforces the Rent Act 6-month advance cap for rentals", () => {
    expect(() =>
      business.validateRentAdvance({
        type: "RENT",
        rent_advance_months: 7,
      }),
    ).toThrowError(/6-month statutory cap/);
    expect(() =>
      business.validateRentAdvance({ type: "RENTAL", rent_advance_months: 7 }),
    ).toThrow();
    expect(business.validateRentAdvance({ type: "RENT", rent_advance_months: 6 })).toMatchObject({
      rentAdvanceMonths: 6,
      statutoryAdvanceCapMonths: 6,
    });
  });

  it("generates an alias, screens NLP leaks and flags polygon collisions", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: "owner-1",
      accountRole: "BUSINESS",
      kycStatus: "VERIFIED",
      businessProfile: null,
    });
    prismaMock.propertyListing.findMany.mockResolvedValue([
      { id: "other-1", parcelGeoJson: OVERLAPPING, publicAliasCode: "SDR-PROP-9999" },
    ]);
    prismaMock.propertyListing.create.mockImplementation(async ({ data }) => ({
      id: "listing-1",
      ...data,
    }));

    const row = await business.createBusinessListing("owner-1", {
      title: "Prime land - call 0244123456",
      description: "Contact me on WhatsApp or owner@example.com",
      priceGhs: 50000,
      region: "Greater Accra",
      parcelGeoJson: SQUARE,
    });

    expect(row.publicAliasCode).toMatch(/^SDR-PROP-\d{4}$/);
    expect(row.title).not.toContain("0244123456");
    expect(row.description).not.toContain("owner@example.com");
    expect(row.description).not.toMatch(/whatsapp/i);
    expect(row.nlpFlags).toEqual(
      expect.arrayContaining(["PHONE_NUMBER", "EMAIL", "SOCIAL_HANDLE", "OVERLAP_DETECTED"]),
    );
    expect(row.overlapDetected).toBe(true);
    expect(row.vettingFeePaid).toBe(false);
    expect(row.publishedToMainApp).toBe(false);
    expect(row.overlapDetails).toMatchObject({
      matches: [expect.objectContaining({ id: "other-1", source: "LISTING" })],
    });
  });

  it("uses verification_status and overlap flags to halt publication", async () => {
    const listing = {
      id: "listing-1",
      ownerId: "owner-1",
      title: "Land",
      description: "Good land",
      publicAliasCode: "SDR-PROP-1234",
      vettingFeePaid: false,
      overlapDetected: false,
      verificationStatus: "SUBMITTED",
      publishedToMainApp: false,
      publishedAt: null,
      badge: null,
      verifiedAt: null,
      status: "PENDING_VERIFICATION",
    };
    prismaMock.propertyListing.findUnique.mockResolvedValue(listing);

    await expect(business.submitListingForLegalQueue("owner-1", "listing-1")).rejects.toMatchObject(
      { statusCode: 403, code: "VETTING_FEE_UNPAID" },
    );
    expect(prismaMock.propertyListing.update).not.toHaveBeenCalled();

    prismaMock.payment.findUnique.mockResolvedValue({
      id: "pay-1",
      reference: "vet-ref",
      status: "SUCCESS",
      userId: "owner-1",
    });
    prismaMock.propertyListing.update.mockResolvedValue({
      ...listing,
      vettingFeePaid: true,
    });
    await business.payVettingFee("owner-1", "listing-1", {
      payment_reference: "vet-ref",
    });
    expect(prismaMock.propertyListing.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          vettingFeePaid: true,
          vettingFeePaymentId: "pay-1",
        }),
      }),
    );

    const paid = { ...listing, vettingFeePaid: true };
    prismaMock.propertyListing.findUnique.mockResolvedValue(paid);
    prismaMock.propertyListing.update.mockResolvedValue({
      ...paid,
      status: "PENDING_VERIFICATION",
      verificationStatus: "SUBMITTED",
    });
    await business.submitListingForLegalQueue("owner-1", "listing-1");
    expect(prismaMock.propertyListing.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "PENDING_VERIFICATION",
          verificationStatus: "SUBMITTED",
        }),
      }),
    );

    // An overlap still blocks publication at the legal portal, even when the
    // legal status and vetting fee are otherwise complete.
    prismaMock.propertyListing.findUnique.mockResolvedValue({
      ...paid,
      overlapDetected: true,
    });
    const blocked = await business.recordLegalVerification(
      "listing-1",
      "clerk-1",
      { verification_status: "GELIS_VERIFIED" },
      { accountRole: "LEGAL_CLERK" },
    );
    expect(blocked.publishedToMainApp).toBe(false);
    expect(blocked.publicationBlocked).toBe("OVERLAP_DETECTED");
  });

  it("legal portal publishes only when GELIS_VERIFIED and vetting fee is paid", async () => {
    const base = {
      id: "listing-1",
      ownerId: "owner-1",
      title: "Land",
      description: "Good land",
      publicAliasCode: "SDR-PROP-1234",
      vettingFeePaid: false,
      overlapDetected: false,
      verificationStatus: "SUBMITTED",
      publishedToMainApp: false,
      publishedAt: null,
      badge: null,
      verifiedAt: null,
      status: "PENDING_VERIFICATION",
      gelisRef: null,
      gelisFindings: null,
      searchReportPdfUrl: null,
    };
    prismaMock.propertyListing.findUnique.mockResolvedValue(base);
    prismaMock.propertyListing.update.mockImplementation(async ({ data }) => ({
      ...base,
      ...data,
    }));

    const unpaid = await business.recordLegalVerification(
      "listing-1",
      "clerk-1",
      {
        verification_status: "GELIS_VERIFIED",
        search_report_pdf_url: "https://docs.example/report.pdf",
        gelis_findings: "Clear title, no encumbrances.",
      },
      { accountRole: "LEGAL_CLERK" },
    );
    expect(unpaid.publishedToMainApp).toBe(false);
    expect(unpaid.publicationBlocked).toBe("VETTING_FEE_UNPAID");
    expect(prismaMock.propertyListing.update.mock.calls[0][0].data).toMatchObject({
      verificationStatus: "GELIS_VERIFIED",
      searchReportPdfUrl: "https://docs.example/report.pdf",
      gelisFindings: "Clear title, no encumbrances.",
      publishedToMainApp: false,
    });

    prismaMock.propertyListing.findUnique.mockResolvedValue({
      ...base,
      vettingFeePaid: true,
    });
    const paid = await business.recordLegalVerification(
      "listing-1",
      "clerk-1",
      { verification_status: "GELIS_VERIFIED" },
      { accountRole: "LEGAL_CLERK" },
    );
    expect(paid.publishedToMainApp).toBe(true);
    expect(paid.status).toBe("VERIFIED");
    expect(prismaMock.propertyListing.update.mock.calls[1][0].data).toMatchObject({
      publishedToMainApp: true,
      status: "VERIFIED",
    });

    prismaMock.propertyListing.findUnique.mockResolvedValue({
      ...base,
      vettingFeePaid: true,
    });
    const notClear = await business.recordLegalVerification(
      "listing-1",
      "clerk-1",
      { verification_status: "ENCUMBRANCE_FOUND" },
      { accountRole: "LAWYER" },
    );
    expect(notClear.publishedToMainApp).toBe(false);
  });

  it("denies legal portal access to non-legal accounts", async () => {
    await expect(
      business.recordLegalVerification(
        "listing-1",
        "owner-1",
        { verification_status: "GELIS_VERIFIED" },
        { accountRole: "PROPERTY_OWNER" },
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "LEGAL_PORTAL_ACCESS_REQUIRED" });
  });
});

describe("Main App published listing serializer", () => {
  it("lists strictly published_to_main_app rows and strips owner/PII/exact coords", async () => {
    prismaMock.propertyListing.findMany.mockResolvedValue([
      {
        id: "listing-1",
        ownerId: "secret-owner",
        publicAliasCode: "SDR-PROP-4092",
        title: "Sanitized title",
        sanitizedTitle: "Sanitized title",
        description: "Sanitized description",
        sanitizedDescription: "Sanitized description",
        priceGhs: 1234,
        currency: "GHS",
        type: "SALE",
        kind: "RESIDENTIAL",
        region: "Greater Accra",
        district: "Accra",
        address: "12 Exact Street",
        latitude: 5.603717,
        longitude: -0.186964,
        owner: { id: "secret-owner", fullName: "Secret Owner", email: "secret@example.com" },
        parcelGeoJson: SQUARE,
        documents: ["https://docs/title.pdf"],
        gelisFindings: "Private legal findings",
        searchReportPdfUrl: "https://docs/report.pdf",
        verificationStatus: "GELIS_VERIFIED",
        publishedAt: new Date("2026-12-24T00:00:00.000Z"),
        createdAt: new Date("2026-12-01T00:00:00.000Z"),
      },
    ]);
    prismaMock.propertyListing.count.mockResolvedValue(1);

    const result = await business.listPublishedMainApp({}, 20, 0);

    expect(prismaMock.propertyListing.findMany.mock.calls[0][0].where).toEqual({
      publishedToMainApp: true,
    });
    expect(result.total).toBe(1);
    const row = result.rows[0] as Record<string, unknown>;
    expect(row.publicAliasCode).toBe("SDR-PROP-4092");
    expect(row.approximateLocation).toEqual({ latitude: 5.6, longitude: -0.19 });
    for (const forbidden of [
      "owner",
      "ownerId",
      "address",
      "latitude",
      "longitude",
      "parcelGeoJson",
      "documents",
      "gelisFindings",
      "searchReportPdfUrl",
    ]) {
      expect(row[forbidden]).toBeUndefined();
    }
    expect(JSON.stringify(row)).not.toContain("secret@example.com");
    expect(JSON.stringify(row)).not.toContain("Secret Owner");
  });

  it("screens reviews through DLP before indexing", async () => {
    prismaMock.propertyListing.findUnique.mockResolvedValue({
      id: "listing-1",
      publishedToMainApp: true,
    });
    prismaMock.listingReview.upsert.mockImplementation(async ({ create }) => ({
      id: "review-1",
      ...create,
    }));

    const review = await business.createListingReview("client-1", "listing-1", {
      rating: 5,
      body: "Great agent, call 0244123456 or paypal.me/agent",
    });

    expect(review.body).not.toContain("0244123456");
    expect(review.body).not.toContain("paypal.me");
    expect(review.nlpFlags).toEqual(expect.arrayContaining(["PHONE_NUMBER", "PAYMENT_LINK"]));
  });
});

describe("SDR-moderated inquiries and restricted thread", () => {
  const listing = {
    id: "listing-1",
    ownerId: "owner-1",
    publicAliasCode: "SDR-PROP-4092",
    publishedToMainApp: true,
  };

  it("requires service-fee confirmation and dispatches a one-time owner code", async () => {
    prismaMock.propertyListing.findUnique.mockResolvedValue(listing);

    await expect(inquiry.createInquiry("client-1", "listing-1", {})).rejects.toMatchObject({
      statusCode: 402,
      code: "SERVICE_FEE_CONFIRMATION_REQUIRED",
    });
    expect(prismaMock.businessInquiry.create).not.toHaveBeenCalled();

    prismaMock.businessInquiry.create.mockImplementation(async ({ data }) => ({
      id: "inq-1",
      ...data,
    }));

    const createdInquiry = await inquiry.createInquiry("client-1", "listing-1", {
      service_fee_confirmed: true,
    });

    const createData = prismaMock.businessInquiry.create.mock.calls.at(-1)![0].data;
    expect(createData).toMatchObject({
      listingId: "listing-1",
      clientId: "client-1",
      ownerId: "owner-1",
      sdrStaffId: "sdr-1",
      status: "PENDING_OWNER_ACCEPTANCE",
      serviceFeePaid: true,
    });
    expect(createData.clientAliasCode).toMatch(/^SDR-CLIENT-\d{4}$/);
    expect(createData.ownerAccessCode).toMatch(/^\d{6}$/);
    expect((createdInquiry as Record<string, unknown>).ownerAccessCode).toBeUndefined();

    const outboxCall = prismaMock.notificationOutbox.upsert.mock.calls[0][0];
    expect(outboxCall.create).toMatchObject({
      eventType: "BUSINESS_INQUIRY_OWNER_ACCESS_CODE",
      aggregateId: "inq-1",
      recipientUserId: "owner-1",
    });
    expect(outboxCall.create.payload.ownerAccessCode).toBe(createData.ownerAccessCode);
    expect(prismaMock.inquiryAuditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          inquiryId: "inq-1",
          action: "INQUIRY_CREATED",
        }),
      }),
    );
  });

  it("accepts with the owner code and unlocks the three-party restricted thread", async () => {
    const pending = {
      id: "inq-1",
      listingId: "listing-1",
      clientId: "client-1",
      ownerId: "owner-1",
      sdrStaffId: "sdr-1",
      status: "PENDING_OWNER_ACCEPTANCE",
      clientAliasCode: "SDR-CLIENT-1001",
      ownerAccessCode: "123456",
      ownerAccessCodeExpiresAt: new Date(Date.now() + 60_000),
      ownerAccessCodeConsumedAt: null,
      conversationId: null,
      listing: { publicAliasCode: "SDR-PROP-4092" },
    };
    prismaMock.businessInquiry.findUnique.mockResolvedValue(pending);

    await expect(
      inquiry.acceptInquiry("owner-1", "inq-1", { owner_access_code: "000000" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "INVALID_OWNER_ACCESS_CODE" });

    prismaMock.conversation.create.mockResolvedValue({ id: "conv-1", participants: [] });
    prismaMock.businessInquiry.update.mockImplementation(async ({ data }) => ({
      ...pending,
      ...data,
      listing: pending.listing,
    }));

    const accepted = await inquiry.acceptInquiry("owner-1", "inq-1", {
      owner_access_code: "123456",
    });

    expect(accepted.status).toBe("ACCEPTED");
    expect(accepted.thread.restricted).toBe(true);
    expect(accepted.thread.participants).toEqual([
      { role: "CLIENT_ALIAS", alias: "SDR-CLIENT-1001" },
      { role: "SDR_STAFF", alias: "SDR Support" },
      { role: "OWNER", alias: "SDR-PROP-4092" },
    ]);
    expect(prismaMock.businessInquiry.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "ACCEPTED",
          ownerAccessCode: null,
          conversationId: "conv-1",
        }),
      }),
    );
    expect(prismaMock.conversation.create).toHaveBeenCalledWith({
      data: { participants: ["client-1", "sdr-1", "owner-1"] },
    });
  });

  it("redacts every chat message and records legal-handoff audit flags", async () => {
    prismaMock.businessInquiry.findUnique.mockResolvedValue({
      id: "inq-1",
      listingId: "listing-1",
      clientId: "client-1",
      ownerId: "owner-1",
      sdrStaffId: "sdr-1",
      status: "ACCEPTED",
      clientAliasCode: "SDR-CLIENT-1001",
      listing: { publicAliasCode: "SDR-PROP-4092" },
    });
    prismaMock.businessInquiryMessage.create.mockImplementation(async ({ data }) => ({
      id: "msg-1",
      ...data,
      createdAt: new Date(),
    }));

    const message = await inquiry.postInquiryMessage(
      "inq-1",
      "client-1",
      "Call me on +233201234567 or pay via https://paypal.me/client and send deposit off-platform",
    );

    expect(message.body).not.toContain("+233201234567");
    expect(message.body).not.toContain("paypal.me");
    expect(message.body).not.toMatch(/off-platform/i);
    expect(message.dlpFlags).toEqual(
      expect.arrayContaining(["PHONE_NUMBER", "PAYMENT_LINK", "SCAM_PHRASE"]),
    );
    expect(message.dlpRedacted).toBe(true);
    expect(message.senderRole).toBe("CLIENT_ALIAS");
    expect(message.senderAlias).toBe("SDR-CLIENT-1001");

    const actions = prismaMock.inquiryAuditLog.create.mock.calls.map((call) => call[0].data.action);
    expect(actions).toEqual(
      expect.arrayContaining(["MESSAGE_SENT", "DLP_REDACTED", "LEGAL_HANDOFF_FLAGGED"]),
    );
    const legalAudit = prismaMock.inquiryAuditLog.create.mock.calls.find(
      (call) => call[0].data.action === "LEGAL_HANDOFF_FLAGGED",
    );
    expect(legalAudit![0].data.flags).toEqual(
      expect.arrayContaining(["PAYMENT_LINK", "SCAM_PHRASE"]),
    );
  });

  it("blocks posting until the owner accepts and non-participants", async () => {
    prismaMock.businessInquiry.findUnique.mockResolvedValue({
      id: "inq-1",
      listingId: "listing-1",
      clientId: "client-1",
      ownerId: "owner-1",
      sdrStaffId: "sdr-1",
      status: "PENDING_OWNER_ACCEPTANCE",
      clientAliasCode: "SDR-CLIENT-1001",
    });
    await expect(inquiry.postInquiryMessage("inq-1", "client-1", "Hello")).rejects.toMatchObject({
      statusCode: 403,
      code: "INQUIRY_NOT_ACCEPTED",
    });

    prismaMock.businessInquiry.findUnique.mockResolvedValue({
      id: "inq-1",
      listingId: "listing-1",
      clientId: "client-1",
      ownerId: "owner-1",
      sdrStaffId: "sdr-1",
      status: "ACCEPTED",
      clientAliasCode: "SDR-CLIENT-1001",
    });
    await expect(inquiry.postInquiryMessage("inq-1", "stranger-1", "Hello")).rejects.toMatchObject({
      statusCode: 403,
      code: "NOT_A_THREAD_PARTICIPANT",
    });
  });
});
