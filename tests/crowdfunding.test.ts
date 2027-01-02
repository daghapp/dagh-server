import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  campaign: {
    create: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
  },
  contribution: {
    create: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
  },
  payment: { upsert: vi.fn() },
  paymentRisk: { upsert: vi.fn() },
  transactionFlag: { create: vi.fn() },
  ledgerTransaction: { create: vi.fn() },
};

const stripeMock = vi.hoisted(() => ({
  createStripeCheckout: vi.fn(async ({ reference }: { reference: string }) => {
    return `https://checkout.stripe.test/${reference}`;
  }),
  isStripeConfigured: vi.fn(() => true),
  verifyStripeSignature: vi.fn(() => true),
  parseStripeEvent: vi.fn(),
}));
const paypalMock = vi.hoisted(() => ({
  createPaypalOrder: vi.fn(async ({ reference }: { reference: string }) => {
    return `https://paypal.test/order/${reference}`;
  }),
  isPaypalConfigured: vi.fn(() => true),
  verifyPaypalWebhook: vi.fn(async () => true),
  parsePaypalEvent: vi.fn(),
}));

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/services/stripe.service.js", () => stripeMock);
vi.mock("../src/services/paypal.service.js", () => paypalMock);
vi.mock("../src/helpers/admin-activity.js", () => ({
  logAdminActivity: vi.fn(async () => undefined),
  AdminEntityType: { CAMPAIGN: "CAMPAIGN" },
}));
vi.mock("../src/helpers/ledger.js", () => ({ getAccountId: vi.fn(async () => "account-1") }));

const {
  resolveCollectionModes,
  normalizeCollectionMode,
  createCampaign,
  updateCampaign,
  publishCampaign,
  listCampaigns,
  getCampaign,
  initiateContribution,
  handleWebhook,
  confirmManualContribution,
} = await import("../src/modules/crowdfunding/crowdfunding.service.js");

const LIVE_CAMPAIGN = {
  id: "c1",
  creatorId: "creator",
  title: "Community borehole",
  description: "Water for the village",
  goalAmount: 100,
  raisedAmount: 0,
  currency: "GHS",
  status: "LIVE",
  collectionMode: "HUBTEL_MOMO",
  collectionModes: ["HUBTEL_MOMO"],
  acceptedProviders: ["HUBTEL_MOMO"],
  collectionInstructions: null,
  collectionDetails: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  stripeMock.createStripeCheckout.mockImplementation(
    async ({ reference }: { reference: string }) => `https://checkout.stripe.test/${reference}`,
  );
  stripeMock.isStripeConfigured.mockReturnValue(true);
  paypalMock.createPaypalOrder.mockImplementation(
    async ({ reference }: { reference: string }) => `https://paypal.test/order/${reference}`,
  );
  paypalMock.isPaypalConfigured.mockReturnValue(true);
  prismaMock.campaign.findUnique.mockResolvedValue(LIVE_CAMPAIGN);
  prismaMock.campaign.create.mockImplementation(async ({ data }: { data: object }) => ({
    id: "c1",
    raisedAmount: 0,
    ...data,
  }));
  prismaMock.campaign.update.mockImplementation(async ({ data }: { data: object }) => ({
    ...LIVE_CAMPAIGN,
    ...data,
  }));
  prismaMock.campaign.findMany.mockResolvedValue([LIVE_CAMPAIGN]);
  prismaMock.campaign.count.mockResolvedValue(1);
  prismaMock.contribution.create.mockImplementation(async ({ data }: { data: object }) => ({
    id: "contrib-1",
    status: "PENDING",
    ...data,
  }));
  prismaMock.contribution.count.mockResolvedValue(0);
  prismaMock.contribution.update.mockImplementation(
    async ({ where, data }: { where: { providerRef: string }; data: Record<string, unknown> }) => ({
      id: "contrib-1",
      campaignId: "c1",
      contributorId: "u1",
      amount: 50,
      currency: "GHS",
      provider: "HUBTEL_MOMO",
      providerRef: where.providerRef ?? "REF-1",
      status: "PENDING",
      ...data,
    }),
  );
  prismaMock.contribution.findMany.mockResolvedValue([]);
  prismaMock.payment.upsert.mockResolvedValue({ id: "pay-1" });
  prismaMock.paymentRisk.upsert.mockResolvedValue({});
  prismaMock.transactionFlag.create.mockResolvedValue({});
  prismaMock.ledgerTransaction.create.mockResolvedValue({});
});

describe("collection mode resolution", () => {
  it("normalizes aliases and defaults to Hubtel Mobile Money", () => {
    expect(resolveCollectionModes({})).toEqual(["HUBTEL_MOMO"]);
    expect(
      resolveCollectionModes({ collectionModes: ["momo", "bank-transfer", "card", "paypal"] }),
    ).toEqual(["HUBTEL_MOMO", "BANK_TRANSFER", "STRIPE", "PAYPAL"]);
    expect(normalizeCollectionMode("cash")).toBe("CASH");
    expect(normalizeCollectionMode("bitcoin")).toBeNull();
  });

  it("rejects unsupported modes", () => {
    expect(() => resolveCollectionModes({ provider: "BITCOIN" })).toThrow(
      /Unsupported collection mode/,
    );
  });
});

describe("campaign creation and share links", () => {
  it("persists accepted collection modes, instructions, details, and a share URL", async () => {
    const campaign = await createCampaign("creator", {
      title: "School books",
      description: "Books for 50 children in the local community school.",
      goalAmount: 5000,
      collectionModes: ["bank-transfer", "cash"],
      collectionInstructions: "Use reference CODE",
      bankDetails: { bankName: "GCB", accountNumber: "123456" },
    });

    const data = prismaMock.campaign.create.mock.calls[0][0].data;
    expect(data.collectionMode).toBe("BANK_TRANSFER");
    expect(data.collectionModes).toEqual(["BANK_TRANSFER", "CASH"]);
    expect(data.acceptedProviders).toEqual(["BANK_TRANSFER", "CASH"]);
    expect(data.collectionInstructions).toBe("Use reference CODE");
    expect(data.collectionDetails).toEqual({ bankName: "GCB", accountNumber: "123456" });
    expect(campaign.shareUrl).toContain("/share/campaign/c1");
  });

  it("updates collection settings for the creator only while draft", async () => {
    prismaMock.campaign.findUnique.mockResolvedValueOnce({ ...LIVE_CAMPAIGN, status: "DRAFT" });
    const updated = await updateCampaign("c1", "creator", {
      collectionModes: ["stripe", "paypal"],
      payoutDetails: { email: "pay@example.com" },
    });
    const patch = prismaMock.campaign.update.mock.calls[0][0].data;
    expect(patch.collectionMode).toBe("STRIPE");
    expect(patch.collectionModes).toEqual(["STRIPE", "PAYPAL"]);
    expect(patch.acceptedProviders).toEqual(["STRIPE", "PAYPAL"]);
    expect(patch.collectionDetails).toEqual({ email: "pay@example.com" });
    expect(updated.shareUrl).toContain("/share/campaign/c1");

    await expect(updateCampaign("c1", "someone-else", { title: "Hijack" })).rejects.toThrow(
      "Not found",
    );
  });

  it("rejects payment detail changes after approval", async () => {
    prismaMock.campaign.findUnique.mockResolvedValueOnce({ ...LIVE_CAMPAIGN, status: "LIVE" });
    await expect(updateCampaign("c1", "creator", { collectionModes: ["stripe"] })).rejects.toThrow(
      "Payment details cannot be changed after approval",
    );
  });

  it("publishes and lists campaigns with share URLs", async () => {
    const published = await publishCampaign("c1", "creator");
    expect(prismaMock.campaign.update).toHaveBeenCalledWith({
      where: { id: "c1" },
      data: { status: "LIVE" },
    });
    expect(published.shareUrl).toContain("/share/campaign/c1");

    const listed = await listCampaigns("LIVE", 10, 0);
    expect(listed.rows[0].shareUrl).toContain("/share/campaign/c1");

    const fetched = await getCampaign("c1");
    expect(fetched?.shareUrl).toContain("/share/campaign/c1");
  });
});

describe("contributions", () => {
  it("returns manual instructions for bank transfer without a checkout URL", async () => {
    prismaMock.campaign.findUnique.mockResolvedValue({
      ...LIVE_CAMPAIGN,
      collectionMode: "BANK_TRANSFER",
      collectionModes: ["BANK_TRANSFER"],
      acceptedProviders: ["BANK_TRANSFER"],
      collectionInstructions: "Transfer to GCB 123456 and keep your reference.",
      collectionDetails: { bankName: "GCB" },
    });

    const result = await initiateContribution("c1", "u1", {
      amount: 200,
      provider: "bank-transfer",
    });

    expect(result.provider).toBe("BANK_TRANSFER");
    expect(result.checkoutUrl).toBeNull();
    expect(result.requiresManualConfirmation).toBe(true);
    expect(result.instructions).toContain("GCB 123456");
    expect(result.collectionDetails).toEqual({ bankName: "GCB" });
    expect(prismaMock.contribution.create.mock.calls[0][0].data.provider).toBe("BANK_TRANSFER");
  });

  it("provides default cash instructions when the campaign has none", async () => {
    prismaMock.campaign.findUnique.mockResolvedValue({
      ...LIVE_CAMPAIGN,
      collectionMode: "CASH",
      collectionModes: ["CASH"],
      acceptedProviders: ["CASH"],
      collectionInstructions: null,
    });

    const result = await initiateContribution("c1", "u1", { amount: 50, provider: "CASH" });
    expect(result.instructions).toMatch(/cash/i);
    expect(result.requiresManualConfirmation).toBe(true);
  });

  it("rejects providers not enabled for the campaign", async () => {
    await expect(
      initiateContribution("c1", "u1", { amount: 50, provider: "STRIPE" }),
    ).rejects.toThrow(/not enabled/);
    expect(prismaMock.contribution.create).not.toHaveBeenCalled();
  });

  it("creates Stripe and PayPal checkout sessions", async () => {
    prismaMock.campaign.findUnique.mockResolvedValue({
      ...LIVE_CAMPAIGN,
      collectionMode: "STRIPE",
      collectionModes: ["STRIPE", "PAYPAL"],
      acceptedProviders: ["STRIPE", "PAYPAL"],
    });

    const stripe = await initiateContribution("c1", "u1", { amount: 80, provider: "STRIPE" });
    expect(stripe.checkoutUrl).toContain("checkout.stripe.test");
    expect(stripe.stripeConfigured).toBe(true);
    expect(stripe.requiresManualConfirmation).toBe(false);
    expect(stripeMock.createStripeCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 80,
        currency: "GHS",
        description: "Contribution to Community borehole",
      }),
    );

    const paypal = await initiateContribution("c1", "u1", { amount: 60, provider: "PAYPAL" });
    expect(paypal.checkoutUrl).toContain("paypal.test");
    expect(paypal.paypalConfigured).toBe(true);
    expect(paypalMock.createPaypalOrder).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 60, currency: "GHS" }),
    );
  });
});

describe("webhooks and manual confirmation", () => {
  it("returns null for an unknown provider reference", async () => {
    prismaMock.contribution.findUnique.mockResolvedValue(null);
    await expect(handleWebhook("NOPE", true)).resolves.toBeNull();
    expect(prismaMock.contribution.update).not.toHaveBeenCalled();
  });

  it("marks a contribution successful once, increments raised, completes the goal, and records a payment", async () => {
    prismaMock.campaign.findUnique.mockResolvedValue({ ...LIVE_CAMPAIGN, raisedAmount: 100 });
    const pendingStripe = {
      id: "contrib-1",
      campaignId: "c1",
      contributorId: "u1",
      amount: 100,
      currency: "GHS",
      provider: "STRIPE",
      providerRef: "REF-1",
      status: "PENDING",
    };
    prismaMock.contribution.findUnique.mockResolvedValue(pendingStripe);
    prismaMock.contribution.update.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        ...pendingStripe,
        ...data,
      }),
    );

    await handleWebhook("REF-1", true);

    expect(prismaMock.contribution.update).toHaveBeenCalledWith({
      where: { providerRef: "REF-1" },
      data: { status: "SUCCESS" },
    });
    expect(prismaMock.campaign.update).toHaveBeenCalledWith({
      where: { id: "c1" },
      data: { raisedAmount: { increment: 100 } },
    });
    expect(prismaMock.campaign.update).toHaveBeenCalledWith({
      where: { id: "c1" },
      data: { status: "COMPLETED" },
    });
    expect(prismaMock.payment.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { reference: "REF-1" },
        create: expect.objectContaining({ method: "CARD", provider: "STRIPE" }),
      }),
    );
  });

  it("is idempotent for repeated success callbacks", async () => {
    prismaMock.contribution.findUnique.mockResolvedValue({
      id: "contrib-1",
      status: "SUCCESS",
      providerRef: "REF-1",
    });
    await handleWebhook("REF-1", true);
    expect(prismaMock.contribution.update).not.toHaveBeenCalled();
    expect(prismaMock.campaign.update).not.toHaveBeenCalled();
  });

  it("can recover a previously failed contribution when a success callback arrives", async () => {
    prismaMock.contribution.findUnique.mockResolvedValue({
      id: "contrib-1",
      campaignId: "c1",
      contributorId: "u1",
      amount: 50,
      currency: "GHS",
      provider: "STRIPE",
      providerRef: "REF-1",
      status: "FAILED",
    });
    await handleWebhook("REF-1", true);
    expect(prismaMock.contribution.update).toHaveBeenCalledWith({
      where: { providerRef: "REF-1" },
      data: { status: "SUCCESS" },
    });
  });

  it("marks pending contributions as failed on failure callbacks", async () => {
    prismaMock.contribution.findUnique.mockResolvedValue({
      id: "contrib-1",
      providerRef: "REF-1",
      status: "PENDING",
    });
    await handleWebhook("REF-1", false);
    expect(prismaMock.contribution.update).toHaveBeenCalledWith({
      where: { providerRef: "REF-1" },
      data: { status: "FAILED" },
    });
    expect(prismaMock.campaign.update).not.toHaveBeenCalled();
  });

  it("allows the campaign creator to confirm bank transfers and cash only", async () => {
    prismaMock.campaign.findUnique.mockResolvedValue(LIVE_CAMPAIGN);
    prismaMock.contribution.findUnique.mockResolvedValue({
      id: "contrib-1",
      campaignId: "c1",
      contributorId: null,
      amount: 75,
      currency: "GHS",
      provider: "BANK_TRANSFER",
      providerRef: "BANK-1",
      status: "PENDING",
    });

    const result = await confirmManualContribution("c1", "contrib-1", "creator");
    expect(result?.status).toBe("SUCCESS");
    expect(prismaMock.campaign.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { raisedAmount: { increment: 75 } } }),
    );

    await expect(confirmManualContribution("c1", "contrib-1", "other-user")).rejects.toThrow(
      "Not allowed",
    );

    prismaMock.contribution.findUnique.mockResolvedValue({
      id: "contrib-2",
      campaignId: "c1",
      provider: "STRIPE",
      providerRef: "STRIPE-1",
      status: "PENDING",
    });
    await expect(confirmManualContribution("c1", "contrib-2", "creator")).rejects.toThrow(
      /Only bank transfer or cash/,
    );
  });
});
