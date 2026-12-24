import crypto from "crypto";
import jwt from "jsonwebtoken";
import { prisma } from "../../config/index.js";
import { generateAccessToken } from "../../helpers/jwt.js";
import { BusinessError } from "./business.errors.js";

/**
 * Main App -> Business App handoff.
 *
 * The Main App issues a short-lived, single-use token carrying only the
 * account identifier and the application intent. Client search history and
 * other Main App state are never copied into the token. The Business App
 * exchanges it once to provision/link the owner/business profile.
 */

export const HANDOFF_SCOPE = "apply-to-list";
export const HANDOFF_TOKEN_KIND = "apply_to_list_handoff";

export type HandoffIntent = "APPLY_TO_LIST" | "PROPERTY_OWNER" | "BUSINESS";

const INTENT_ALIASES: Record<string, HandoffIntent> = {
  APPLY_TO_LIST: "APPLY_TO_LIST",
  APPLY: "APPLY_TO_LIST",
  LIST_PROPERTY: "APPLY_TO_LIST",
  PROPERTY_OWNER: "PROPERTY_OWNER",
  OWNER: "PROPERTY_OWNER",
  BUSINESS: "BUSINESS",
  BUSINESS_OWNER: "BUSINESS",
};

function handoffSecret(): string {
  const secret =
    process.env.HANDOFF_TOKEN_SECRET ||
    process.env.JWT_ACCESS_SECRET ||
    process.env.JWT_MFA_SECRET ||
    (process.env.NODE_ENV === "test" ? "test-handoff-secret" : "");
  if (!secret) {
    throw new BusinessError(
      "Handoff token secret is not configured",
      500,
      "HANDOFF_NOT_CONFIGURED",
    );
  }
  return secret;
}

function ttlSeconds(): number {
  const raw = Number(process.env.HANDOFF_TOKEN_TTL_SECONDS || 600);
  if (!Number.isFinite(raw)) return 600;
  return Math.min(Math.max(Math.floor(raw), 60), 3600);
}

export function normalizeHandoffIntent(input: unknown): HandoffIntent {
  if (typeof input !== "string") return "APPLY_TO_LIST";
  const key = input
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  return INTENT_ALIASES[key] ?? "APPLY_TO_LIST";
}

function roleForIntent(
  intent: HandoffIntent,
  requestedRole?: unknown,
): "PROPERTY_OWNER" | "BUSINESS" {
  const raw = typeof requestedRole === "string" ? requestedRole.trim().toUpperCase() : "";
  if (raw === "BUSINESS") return "BUSINESS";
  if (raw === "PROPERTY_OWNER") return "PROPERTY_OWNER";
  return intent === "BUSINESS" ? "BUSINESS" : "PROPERTY_OWNER";
}

export interface HandoffTokenPayload extends jwt.JwtPayload {
  sub: string;
  accountId: string;
  intent: HandoffIntent;
  requestedRole: "PROPERTY_OWNER" | "BUSINESS";
  scope: string;
  kind: string;
  jti: string;
}

export async function issueApplyToListHandoff(
  user: { id: string; email?: string | null; accountType?: string | null },
  input: { intent?: unknown; applicationIntent?: unknown; accountRole?: unknown } = {},
) {
  if (!user?.id) {
    throw new BusinessError("Unauthorized", 401, "UNAUTHORIZED");
  }
  const intent = normalizeHandoffIntent(input.intent ?? input.applicationIntent);
  const requestedRole = roleForIntent(intent, input.accountRole);
  const jti = crypto.randomUUID();
  const expiresInSeconds = ttlSeconds();
  const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);

  // Only account id + application intent are placed in the token. Any extra
  // body fields (including search history) are deliberately ignored.
  const token = jwt.sign(
    {
      sub: user.id,
      accountId: user.id,
      intent,
      requestedRole,
      scope: HANDOFF_SCOPE,
      kind: HANDOFF_TOKEN_KIND,
      jti,
    },
    handoffSecret(),
    { expiresIn: expiresInSeconds },
  );

  await prisma.authHandoffToken.create({
    data: {
      jti,
      userId: user.id,
      intent,
      scope: HANDOFF_SCOPE,
      expiresAt,
    },
  });

  return {
    handoffToken: token,
    token,
    tokenType: "Bearer",
    scope: HANDOFF_SCOPE,
    intent,
    expiresAt: expiresAt.toISOString(),
    expiresInSeconds,
  };
}

export function verifyHandoffToken(token: string): HandoffTokenPayload {
  if (!token || typeof token !== "string") {
    throw new BusinessError("Handoff token is required", 401, "HANDOFF_TOKEN_REQUIRED");
  }
  let decoded: jwt.JwtPayload | string;
  try {
    decoded = jwt.verify(token, handoffSecret());
  } catch {
    throw new BusinessError("Invalid or expired handoff token", 401, "INVALID_HANDOFF_TOKEN");
  }
  if (!decoded || typeof decoded === "string") {
    throw new BusinessError("Invalid handoff token", 401, "INVALID_HANDOFF_TOKEN");
  }
  const payload = decoded as HandoffTokenPayload;
  if (
    payload.kind !== HANDOFF_TOKEN_KIND ||
    payload.scope !== HANDOFF_SCOPE ||
    !payload.jti ||
    !(payload.sub || payload.accountId)
  ) {
    throw new BusinessError("Invalid handoff token", 401, "INVALID_HANDOFF_TOKEN");
  }
  return payload;
}

export interface ExchangeHandoffInput {
  businessName?: string;
  businessType?: string;
  region?: string;
  district?: string;
  contactPhone?: string;
}

export async function exchangeHandoffToken(token: string, input: ExchangeHandoffInput = {}) {
  const payload = verifyHandoffToken(token);
  const now = new Date();

  const tokenRow = await prisma.authHandoffToken.findUnique({
    where: { jti: payload.jti },
  });
  if (!tokenRow || tokenRow.usedAt || tokenRow.expiresAt <= now) {
    throw new BusinessError(
      "Handoff token has expired or already been used",
      401,
      "HANDOFF_TOKEN_EXPIRED_OR_USED",
    );
  }

  const userId = tokenRow.userId || payload.sub || payload.accountId;
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.isDeleted) {
    throw new BusinessError("Account not found", 401, "ACCOUNT_NOT_FOUND");
  }

  // Consume the token atomically: a second exchange loses the race.
  const consumed = await prisma.authHandoffToken.updateMany({
    where: { jti: payload.jti, usedAt: null },
    data: { usedAt: now },
  });
  if (consumed && typeof consumed.count === "number" && consumed.count === 0) {
    throw new BusinessError(
      "Handoff token has already been used",
      401,
      "HANDOFF_TOKEN_EXPIRED_OR_USED",
    );
  }

  const accountRole = roleForIntent(
    normalizeHandoffIntent(tokenRow.intent || payload.intent),
    payload.requestedRole,
  );

  const kycStatus = user.kycStatus ?? "NOT_STARTED";
  const profile = await prisma.businessProfile.upsert({
    where: { ownerUserId: user.id },
    update: {
      accountRole,
      kycStatus,
      ...(input.businessName ? { businessName: input.businessName } : {}),
      ...(input.businessType !== undefined ? { businessType: input.businessType } : {}),
      ...(input.region !== undefined ? { region: input.region } : {}),
      ...(input.district !== undefined ? { district: input.district } : {}),
      ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone } : {}),
      contactEmail: user.email,
    },
    create: {
      ownerUserId: user.id,
      businessName: input.businessName || user.fullName || user.email,
      businessType: input.businessType ?? null,
      accountRole,
      kycStatus,
      contactEmail: user.email,
      contactPhone: input.contactPhone ?? user.phoneNumber ?? null,
      region: input.region ?? null,
      district: input.district ?? null,
    },
  });

  const updatedUser = await prisma.user.update({
    where: { id: user.id },
    data: { accountRole },
    select: {
      id: true,
      email: true,
      fullName: true,
      accountType: true,
      accountRole: true,
      kycStatus: true,
    },
  });

  const accessToken = generateAccessToken(
    {
      id: user.id,
      email: user.email,
      accountType: user.accountType,
    },
    {
      claims: {
        accountRole,
        businessProfileId: profile.id,
        scope: "business",
      },
    },
  );

  return {
    profile,
    businessProfile: profile,
    user: updatedUser,
    accessToken,
    tokenType: "Bearer",
    linked: true,
  };
}
