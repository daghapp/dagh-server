import { prisma } from "../../config/index.js";
import {
  CrowdfundingStatus as CS,
  PaymentStatus as PS,
  PaymentProviderExt as PPE,
  PaymentTargetType,
  PaymentProvider,
  CampaignCategory as CC,
} from "../../../generated/prisma/client.js";
import { logAdminActivity, AdminEntityType } from "../../helpers/admin-activity.js";
import { getAccountId } from "../../helpers/ledger.js";
import { createStripeCheckout, isStripeConfigured } from "../../services/stripe.service.js";
import { createPaypalOrder, isPaypalConfigured } from "../../services/paypal.service.js";
import { CANONICAL_PUBLIC_ORIGIN } from "../../config/public-url.js";

const API_BASE_URL = (process.env.API_URL || CANONICAL_PUBLIC_ORIGIN || "").replace(/\/$/, "");

/** Public share/preview URL for a campaign (resolved by `GET /share/campaign/:id`). */
export function campaignShareUrl(id: string): string {
  return `${API_BASE_URL}/share/campaign/${encodeURIComponent(id)}`;
}

function withShareUrl<T extends { id: string }>(row: T): T & { shareUrl: string } {
  return { ...row, shareUrl: campaignShareUrl(row.id) };
}

export const COLLECTION_MODES = [
  "HUBTEL_MOMO",
  "STRIPE",
  "PAYPAL",
  "BANK_TRANSFER",
  "CASH",
] as const;
export type CollectionMode = (typeof COLLECTION_MODES)[number];

const COLLECTION_MODE_ALIASES: Record<string, CollectionMode> = {
  HUBTEL_MOMO: "HUBTEL_MOMO",
  HUBTEL: "HUBTEL_MOMO",
  MOMO: "HUBTEL_MOMO",
  MOBILE_MONEY: "HUBTEL_MOMO",
  MOBILEMONEY: "HUBTEL_MOMO",
  HUBTEL_MOBILE_MONEY: "HUBTEL_MOMO",
  STRIPE: "STRIPE",
  CARD: "STRIPE",
  CARDS: "STRIPE",
  CREDIT_CARD: "STRIPE",
  DEBIT_CARD: "STRIPE",
  CARD_PAYMENT: "STRIPE",
  PAYPAL: "PAYPAL",
  BANK: "BANK_TRANSFER",
  BANK_TRANSFER: "BANK_TRANSFER",
  BANK_DEPOSIT: "BANK_TRANSFER",
  MANUAL: "BANK_TRANSFER",
  OFFLINE: "BANK_TRANSFER",
  CASH: "CASH",
};

export function normalizeCollectionMode(value: unknown): CollectionMode | null {
  if (typeof value !== "string") return null;
  const key = value
    .trim()
    .toUpperCase()
    .replace(/[-\s]+/g, "_");
  if (!key) return null;
  const direct = COLLECTION_MODE_ALIASES[key];
  if (direct) return direct;
  // Accept values like "HUBTEL_MOMO" already or "bank-transfer".
  if ((COLLECTION_MODES as readonly string[]).includes(key)) return key as CollectionMode;
  return null;
}

function collectModeInput(data: Record<string, unknown>): unknown[] {
  const out: unknown[] = [];
  for (const key of [
    "collectionModes",
    "collectionMethods",
    "paymentMethods",
    "acceptedProviders",
    "providers",
    "acceptedPaymentMethods",
  ]) {
    const value = data[key];
    if (Array.isArray(value)) out.push(...value);
    else if (typeof value === "string" && value.trim()) {
      out.push(
        ...value
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean),
      );
    }
  }
  for (const key of [
    "collectionMode",
    "collectionMethod",
    "paymentMethod",
    "acceptedProvider",
    "provider",
  ]) {
    const value = data[key];
    if (value !== undefined && value !== null && value !== "") out.push(value);
  }
  return out;
}

export function resolveCollectionModes(data: Record<string, unknown>): CollectionMode[] {
  const raw = collectModeInput(data);
  if (raw.length === 0) return ["HUBTEL_MOMO"];
  const modes: CollectionMode[] = [];
  for (const value of raw) {
    const normalized = normalizeCollectionMode(value);
    if (!normalized) {
      throw new Error(
        `Unsupported collection mode "${String(value)}". Supported modes: ${COLLECTION_MODES.join(", ")}`,
      );
    }
    if (!modes.includes(normalized)) modes.push(normalized);
  }
  return modes.length > 0 ? modes : ["HUBTEL_MOMO"];
}

function resolveCollectionDetails(data: Record<string, unknown>): unknown | undefined {
  const handoff = data.collection;
  if (handoff && typeof handoff === "object" && !Array.isArray(handoff)) {
    const c = handoff as Record<string, unknown>;
    const method = String(c.method ?? "").toUpperCase();
    if (method === "MOBILE_MONEY") {
      return {
        method: "MOBILE_MONEY",
        network: c.network ?? null,
        accountName: c.accountName ?? null,
        accountNumber: c.accountNumber ?? null,
      };
    }
    if (method === "BANK_TRANSFER") {
      return {
        method: "BANK_TRANSFER",
        bankName: c.bankName ?? null,
        accountName: c.accountName ?? null,
        accountNumber: c.accountNumber ?? null,
        swiftCode: c.swiftCode ?? null,
      };
    }
    if (method === "ONLINE") {
      return { method: "ONLINE", link: c.link ?? null };
    }
    return c;
  }
  const value =
    data.collectionDetails ??
    data.payoutDetails ??
    data.bankDetails ??
    data.collectionAccountDetails;
  if (value === undefined) return undefined;
  if (value === null) return null;
  return value;
}

function normalizeHandoffCollectionMode(data: Record<string, unknown>): CollectionMode[] | null {
  const handoff = data.collection;
  if (!handoff || typeof handoff !== "object" || Array.isArray(handoff)) return null;
  const method = String((handoff as any).method ?? "").toUpperCase();
  if (method === "MOBILE_MONEY") return ["HUBTEL_MOMO"];
  if (method === "BANK_TRANSFER") return ["BANK_TRANSFER"];
  if (method === "ONLINE") return ["STRIPE"]; // online link-based; keep compatible
  return null;
}

export function collectionForResponse(row: any, opts?: { includeSensitive?: boolean }) {
  const details =
    row?.collectionDetails && typeof row.collectionDetails === "object"
      ? row.collectionDetails
      : null;
  if (!details) return null;
  const method = String((details as any).method ?? "").toUpperCase();
  const includeSensitive = opts?.includeSensitive ?? false;
  if (method === "MOBILE_MONEY") {
    return {
      method: "MOBILE_MONEY",
      network: (details as any).network ?? null,
      accountName: (details as any).accountName ?? null,
      accountNumber: includeSensitive ? ((details as any).accountNumber ?? null) : null,
    };
  }
  if (method === "BANK_TRANSFER") {
    return {
      method: "BANK_TRANSFER",
      bankName: (details as any).bankName ?? null,
      accountName: (details as any).accountName ?? null,
      accountNumber: includeSensitive ? ((details as any).accountNumber ?? null) : null,
      swiftCode: includeSensitive ? ((details as any).swiftCode ?? null) : null,
    };
  }
  if (method === "ONLINE") {
    return { method: "ONLINE", link: (details as any).link ?? null };
  }
  return includeSensitive ? details : { method: method || "UNKNOWN" };
}

export async function createCampaign(creatorId: string, data: any) {
  const title = String(data.title ?? "").trim();
  const description = String(data.description ?? "").trim();
  if (title.length < 5 || title.length > 100) throw new Error("title must be 5 to 100 characters");
  if (description.length < 30) throw new Error("description must be at least 30 characters");
  const goalAmount = Number(data.goalAmount);
  if (!Number.isFinite(goalAmount) || goalAmount <= 0)
    throw new Error("goalAmount must be a positive number");
  const currency = String(data.currency ?? "GHS").toUpperCase();
  const allowedCurrencies = new Set(["GHS", "USD", "GBP", "EUR"]);
  if (!allowedCurrencies.has(currency))
    throw new Error("currency must be one of GHS, USD, GBP, EUR");

  const category = Object.values(CC).includes(data.category) ? (data.category as CC) : CC.GENERAL;
  const handoffModes = normalizeHandoffCollectionMode(data);
  const collectionModes = handoffModes ?? resolveCollectionModes(data);
  const collectionMode = collectionModes[0];
  const acceptedProviders = collectionModes as unknown as PPE[];
  const details = resolveCollectionDetails(data);
  if (data.collection && !details) throw new Error("collection details are required");
  // Basic validation for handoff collection
  if (details && typeof details === "object" && (details as any).method) {
    const m = String((details as any).method).toUpperCase();
    if (m === "ONLINE") {
      const link = String((details as any).link ?? "");
      if (!/^https:\/\//i.test(link)) throw new Error("collection.link must be an https URL");
    }
    if (m === "MOBILE_MONEY") {
      if (
        !String((details as any).accountName ?? "").trim() ||
        !String((details as any).accountNumber ?? "").trim() ||
        !String((details as any).network ?? "").trim()
      ) {
        throw new Error("Mobile money collection requires network, accountName, and accountNumber");
      }
    }
    if (m === "BANK_TRANSFER") {
      if (
        !String((details as any).bankName ?? "").trim() ||
        !String((details as any).accountName ?? "").trim() ||
        !String((details as any).accountNumber ?? "").trim()
      ) {
        throw new Error(
          "Bank transfer collection requires bankName, accountName, and accountNumber",
        );
      }
    }
  }
  const row = await prisma.campaign.create({
    data: {
      creatorId,
      title,
      description,
      goalAmount,
      currency,
      status: CS.DRAFT,
      category,
      startDate: data.startDate ? new Date(data.startDate) : null,
      endDate: data.endDate ? new Date(data.endDate) : null,
      collectionMode,
      collectionModes,
      acceptedProviders,
      collectionInstructions:
        typeof data.collectionInstructions === "string"
          ? data.collectionInstructions.trim() || null
          : typeof data.payoutInstructions === "string"
            ? data.payoutInstructions.trim() || null
            : null,
      ...(details !== undefined ? { collectionDetails: details as never } : {}),
    },
  });
  return {
    ...withShareUrl(row),
    collection: collectionForResponse(row, { includeSensitive: true }),
    raisedAmount: row.raisedAmount,
  };
}

/** Update campaign details or collection settings. Only the creator may edit. */
export async function updateCampaign(id: string, creatorId: string, data: any) {
  const row = await prisma.campaign.findUnique({ where: { id } });
  if (!row || row.creatorId !== creatorId) throw new Error("Not found");

  const patch: Record<string, unknown> = {};
  if (data.title !== undefined) patch.title = String(data.title).trim();
  if (data.description !== undefined) patch.description = String(data.description).trim();
  if (data.goalAmount !== undefined) patch.goalAmount = data.goalAmount;
  if (data.currency !== undefined) patch.currency = String(data.currency).toUpperCase();
  if (data.category !== undefined) {
    patch.category = Object.values(CC).includes(data.category) ? data.category : CC.GENERAL;
  }
  if (data.startDate !== undefined) {
    patch.startDate = data.startDate ? new Date(data.startDate) : null;
  }
  if (data.endDate !== undefined) {
    patch.endDate = data.endDate ? new Date(data.endDate) : null;
  }
  const wantsCollectionChange =
    collectModeInput(data).length > 0 || Object.prototype.hasOwnProperty.call(data, "collection");
  if (wantsCollectionChange) {
    // Handoff: don't let payment details change after approval without another review.
    if (row.status !== CS.DRAFT) {
      throw new Error("Payment details cannot be changed after approval");
    }
    const handoffModes = normalizeHandoffCollectionMode(data);
    const collectionModes = handoffModes ?? resolveCollectionModes(data);
    patch.collectionMode = collectionModes[0];
    patch.collectionModes = collectionModes;
    patch.acceptedProviders = collectionModes as unknown as PPE[];
  }
  const instruction =
    data.collectionInstructions !== undefined
      ? data.collectionInstructions
      : data.payoutInstructions;
  if (instruction !== undefined) {
    patch.collectionInstructions =
      typeof instruction === "string" ? instruction.trim() || null : null;
  }
  const hasDetails = [
    "collectionDetails",
    "payoutDetails",
    "bankDetails",
    "collectionAccountDetails",
    "collection",
  ].some((key) => Object.prototype.hasOwnProperty.call(data, key));
  if (hasDetails) {
    if (row.status !== CS.DRAFT) {
      throw new Error("Payment details cannot be changed after approval");
    }
    patch.collectionDetails = resolveCollectionDetails(data) ?? null;
  }

  if (Object.keys(patch).length === 0) return withShareUrl(row);
  const updated = await prisma.campaign.update({
    where: { id },
    data: patch as never,
  });
  return withShareUrl(updated);
}

export async function publishCampaign(id: string, creatorId: string) {
  const row = await prisma.campaign.findUnique({ where: { id } });
  if (!row || row.creatorId !== creatorId) throw new Error("Not found");
  if (row.status === CS.CANCELLED) throw new Error("Cancelled campaigns cannot be published");
  const updated = await prisma.campaign.update({
    where: { id },
    data: { status: CS.LIVE },
  });
  return withShareUrl(updated);
}

export async function listCampaigns(
  status?: string,
  limit = 20,
  offset = 0,
  opts?: { includeSensitive?: boolean },
) {
  // Public handoff: list approved campaigns only.
  const where = status ? { status: status as CS } : { status: CS.LIVE };
  const [rows, total] = await Promise.all([
    prisma.campaign.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      include: { creator: { select: { id: true, fullName: true } } },
    }),
    prisma.campaign.count({ where }),
  ]);
  return {
    rows: rows.map((row: any) => ({
      ...withShareUrl(row),
      raisedAmount: row.raisedAmount,
      collection: collectionForResponse(row, { includeSensitive: opts?.includeSensitive ?? false }),
    })),
    total,
  };
}

export async function getCampaign(
  id: string,
  opts?: { includeSensitive?: boolean; viewerId?: string | null },
) {
  const row = await prisma.campaign.findUnique({
    where: { id },
    include: {
      creator: { select: { id: true, fullName: true } },
      contributions: { where: { status: PS.SUCCESS }, orderBy: { createdAt: "desc" }, take: 20 },
    },
  });
  if (!row) return null;
  // Handoff: GET /campaigns/:id should return 404 when not available to caller.
  const isOwner = opts?.viewerId && row.creatorId === opts.viewerId;
  if (row.status !== CS.LIVE && !isOwner) return null;
  return {
    ...withShareUrl(row),
    raisedAmount: row.raisedAmount,
    collection: collectionForResponse(row, { includeSensitive: opts?.includeSensitive ?? false }),
  };
}

function campaignAcceptedModes(campaign: {
  collectionMode?: string | null;
  collectionModes?: string[] | null;
  acceptedProviders?: string[] | null;
}): CollectionMode[] {
  const raw: unknown[] = [];
  if (Array.isArray(campaign.acceptedProviders) && campaign.acceptedProviders.length > 0) {
    raw.push(...campaign.acceptedProviders);
  }
  if (Array.isArray(campaign.collectionModes) && campaign.collectionModes.length > 0) {
    raw.push(...campaign.collectionModes);
  }
  if (raw.length === 0 && campaign.collectionMode) raw.push(campaign.collectionMode);
  const modes: CollectionMode[] = [];
  for (const value of raw) {
    const normalized = normalizeCollectionMode(value);
    if (normalized && !modes.includes(normalized)) modes.push(normalized);
  }
  if (
    modes.length === 0 &&
    !campaign.collectionMode &&
    !campaign.collectionModes &&
    !campaign.acceptedProviders
  ) {
    modes.push("HUBTEL_MOMO");
  }
  return modes;
}

// Fraud check: velocity + amount sanity
export async function fraudCheck(contributorId: string | null, amount: number, campaignId: string) {
  const flags: string[] = [];
  if (amount <= 0) flags.push("non_positive_amount");
  if (amount > 100000) flags.push("large_amount");
  if (contributorId) {
    const recent = await prisma.contribution.count({
      where: { contributorId, createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } },
    });
    if (recent > 10) flags.push("velocity_exceeded");
  }
  return { ok: flags.length === 0, flags };
}

async function recordRisk(paymentId: string, flags: string[], amount: number) {
  const score = Math.min(100, flags.length * 25 + (amount > 50000 ? 20 : 0));
  const riskLevel = score >= 60 ? "HIGH" : score >= 30 ? "MEDIUM" : "LOW";
  await prisma.paymentRisk.upsert({
    where: { paymentId },
    update: { score, riskLevel, reasons: flags },
    create: { paymentId, score, riskLevel, reasons: flags },
  });
  for (const reason of flags) {
    await prisma.transactionFlag.create({
      data: { paymentId, flaggedBy: "system", reason },
    });
  }
}

async function recordLedger(paymentId: string, amount: number, currency: string) {
  const rate = Number(process.env.PLATFORM_COMMISSION_RATE ?? 0);
  if (!rate || rate <= 0) return;
  try {
    const accountId = await getAccountId("Account_DAGh_Revenue");
    await prisma.ledgerTransaction.create({
      data: {
        accountId,
        paymentId,
        amount: Number((amount * rate).toFixed(2)),
        currency,
        type: "CREDIT",
        description: "Platform commission on crowdfunding contribution",
      },
    });
  } catch {
    // Ledger account not configured; commission accounting is best-effort.
  }
}

async function recordSuccessfulContribution(contribution: {
  id: string;
  campaignId: string;
  contributorId: string | null;
  amount: unknown;
  currency: string;
  provider: PPE;
  providerRef: string;
}) {
  const campaign = await prisma.campaign.findUnique({ where: { id: contribution.campaignId } });
  if (!campaign) return;
  const payerId = contribution.contributorId ?? campaign.creatorId;
  const providerMap: Partial<Record<PPE, PaymentProvider>> = {
    [PPE.STRIPE]: PaymentProvider.STRIPE,
    [PPE.HUBTEL_MOMO]: PaymentProvider.HUBTEL,
  };
  const method =
    contribution.provider === PPE.HUBTEL_MOMO
      ? "MTN_MOMO"
      : contribution.provider === PPE.BANK_TRANSFER
        ? "BANK_TRANSFER"
        : contribution.provider === PPE.CASH
          ? "CASH"
          : "CARD";
  const payment = await prisma.payment.upsert({
    where: { reference: contribution.providerRef },
    update: { status: PS.SUCCESS, paidAt: new Date() },
    create: {
      reference: contribution.providerRef,
      userId: payerId,
      description: `Contribution to ${campaign.title}`,
      targetType: PaymentTargetType.CROWDFUNDING,
      targetId: contribution.campaignId,
      amount: Number(contribution.amount),
      currency: contribution.currency,
      status: PS.SUCCESS,
      method,
      provider: providerMap[contribution.provider] ?? null,
      providerReference: contribution.providerRef,
      paidAt: new Date(),
    },
  });

  const flags = await fraudCheck(
    contribution.contributorId,
    Number(contribution.amount),
    contribution.campaignId,
  );
  if (flags.flags.length > 0) {
    await recordRisk(payment.id, flags.flags, Number(contribution.amount));
  }
  await recordLedger(payment.id, Number(contribution.amount), contribution.currency);
}

export async function initiateContribution(
  campaignId: string,
  contributorId: string | null,
  data: { amount: number; currency?: string; provider?: string; anonymous?: boolean },
) {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign || campaign.status !== CS.LIVE) throw new Error("Campaign not live");

  const allowedModes = campaignAcceptedModes(campaign as never);
  const requestedProvider = data.provider?.trim() || allowedModes[0];
  if (!requestedProvider) throw new Error("provider is required");
  const provider = normalizeCollectionMode(requestedProvider) ?? (requestedProvider as PPE);
  if (!Object.values(PPE).includes(provider as PPE)) {
    throw new Error(`Unsupported payment provider: ${requestedProvider}`);
  }
  if (allowedModes.length > 0 && !allowedModes.includes(provider as CollectionMode)) {
    throw new Error(
      `Provider ${provider} is not enabled for this campaign. Accepted modes: ${allowedModes.join(", ")}`,
    );
  }

  const amount = Number(data.amount);
  if (!Number.isFinite(amount) || amount <= 0)
    throw new Error("Contribution amount must be positive");
  const currency = (data.currency ?? campaign.currency ?? "GHS").toUpperCase();

  const fc = await fraudCheck(contributorId, amount, campaignId);
  if (!fc.ok) throw new Error("Fraud check failed: " + fc.flags.join(","));

  const providerRef = `${provider}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const contribution = await prisma.contribution.create({
    data: {
      campaignId,
      contributorId,
      amount,
      currency,
      provider: provider as PPE,
      providerRef,
      status: PS.PENDING,
      anonymous: !!data.anonymous,
    },
  });

  const campaignRow = campaign as typeof campaign & {
    collectionInstructions?: string | null;
    collectionDetails?: unknown;
  };
  const instructions =
    campaignRow.collectionInstructions ??
    (provider === "BANK_TRANSFER"
      ? "Transfer the amount to the campaign's bank account and keep your reference. The campaign creator will confirm your contribution."
      : provider === "CASH"
        ? "Pay the campaign creator in cash and keep this reference. The creator will confirm your contribution."
        : null);

  let checkoutUrl: string | null = null;
  if (provider === "HUBTEL_MOMO") {
    checkoutUrl = `/payment/processing?ref=${encodeURIComponent(providerRef)}`;
  } else if (provider === "STRIPE") {
    checkoutUrl = await createStripeCheckout({
      reference: providerRef,
      amount,
      currency,
      description: `Contribution to ${campaign.title}`,
      successUrl: `${API_BASE_URL}/payment/verify/${encodeURIComponent(providerRef)}?provider=stripe`,
      cancelUrl: `${API_BASE_URL}/payment/processing?ref=${encodeURIComponent(providerRef)}&cancelled=1`,
    });
  } else if (provider === "PAYPAL") {
    checkoutUrl = await createPaypalOrder({ reference: providerRef, amount, currency });
  }

  return {
    contribution,
    providerRef,
    provider,
    checkoutUrl,
    paymentInstructions: instructions,
    // Additive aliases for clients expecting these names.
    instructions,
    collectionDetails: campaignRow.collectionDetails ?? null,
    requiresManualConfirmation: provider === "BANK_TRANSFER" || provider === "CASH",
    stripeConfigured: provider === "STRIPE" ? isStripeConfigured() : undefined,
    paypalConfigured: provider === "PAYPAL" ? isPaypalConfigured() : undefined,
  };
}

export async function handleWebhook(providerRef: string, success: boolean) {
  const contribution = await prisma.contribution.findUnique({ where: { providerRef } });
  if (!contribution) return null;

  // Idempotent: a repeated success webhook must not increment the campaign twice.
  if (contribution.status === PS.SUCCESS) {
    return contribution;
  }

  if (success) {
    const updated = await prisma.contribution.update({
      where: { providerRef },
      data: { status: PS.SUCCESS },
    });
    await prisma.campaign.update({
      where: { id: contribution.campaignId },
      data: { raisedAmount: { increment: contribution.amount } },
    });
    const c = await prisma.campaign.findUnique({ where: { id: contribution.campaignId } });
    if (c && Number(c.raisedAmount) >= Number(c.goalAmount)) {
      await prisma.campaign.update({ where: { id: c.id }, data: { status: CS.COMPLETED } });
    }
    try {
      await recordSuccessfulContribution(updated);
    } catch (error) {
      // Accounting/risk bookkeeping must not fail the provider webhook — the
      // contribution is already recorded and the campaign total is correct.
      console.error("[crowdfunding] post-payment bookkeeping failed", error);
    }
    return updated;
  }

  if (contribution.status === PS.FAILED) return contribution;
  return prisma.contribution.update({ where: { providerRef }, data: { status: PS.FAILED } });
}

/** Confirm a manual (bank transfer / cash) contribution. Only the campaign creator or an admin may call this. */
export async function confirmManualContribution(
  campaignId: string,
  contributionId: string,
  actorId: string,
  isAdmin = false,
) {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw new Error("Campaign not found");
  if (!isAdmin && campaign.creatorId !== actorId) throw new Error("Not allowed");
  const contribution = await prisma.contribution.findUnique({ where: { id: contributionId } });
  if (!contribution || contribution.campaignId !== campaignId)
    throw new Error("Contribution not found");
  if (contribution.provider !== PPE.BANK_TRANSFER && contribution.provider !== PPE.CASH) {
    throw new Error("Only bank transfer or cash contributions can be confirmed manually");
  }
  return handleWebhook(contribution.providerRef, true);
}

export async function listContributions(campaignId: string, limit = 50, offset = 0) {
  const [rows, total] = await Promise.all([
    prisma.contribution.findMany({
      where: { campaignId },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    prisma.contribution.count({ where: { campaignId } }),
  ]);
  return { rows, total };
}

// ── Admin oversight ────────────────────────────────────────────────────────

export async function adminUpdateStatus(
  id: string,
  adminId: string,
  status: string,
  note?: string,
) {
  const updated = await prisma.campaign.update({
    where: { id },
    data: { status: status as CS },
  });
  await logAdminActivity({
    actorId: adminId,
    entityType: AdminEntityType.CAMPAIGN,
    entityId: id,
    action: "STATUS_CHANGED",
    note,
    metadata: { status },
  });
  return withShareUrl(updated);
}

export async function adminListContributions(limit = 50, offset = 0, status?: string) {
  const where = status ? { status: status as PS } : {};
  const [rows, total] = await Promise.all([
    prisma.contribution.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    prisma.contribution.count({ where }),
  ]);
  return { rows, total };
}
