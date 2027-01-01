import { prisma } from "../config/index.js";
import { resolveAvatarUrl, avatarInitials } from "../helpers/avatar.js";

export type ConnectionStatus =
  | "NONE"
  | "PENDING_SENT"
  | "PENDING_RECEIVED"
  | "CONNECTED"
  | "BLOCKED";

export type AuthorConnection = {
  status: ConnectionStatus;
  requestId: string | null;
  canConnect: boolean;
};

export type AuthorSummary = {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  avatarVersion: string | null;
  avatarFallbackInitials: string;
  isVerified: boolean;
  headline: string | null;
  bioExcerpt: string | null;
  connection: AuthorConnection;
};

type AuthorRow = {
  id: string;
  fullName: string | null;
  username: string | null;
  profileImageUrl: string | null;
  avatarKey: string | null;
  avatarUpdatedAt: Date | null;
  isDeleted: boolean;
  accountStatus: string;
  profile: {
    bio_profile_image_url: string | null;
    profileUrl: string | null;
  } | null;
  verification: { isVerified: boolean } | null;
  datingProfile: { headline: string | null; about: string | null } | null;
  businessProfile: { businessName: string | null; description: string | null } | null;
};

const authorSelect = {
  id: true,
  fullName: true,
  username: true,
  profileImageUrl: true,
  avatarKey: true,
  avatarUpdatedAt: true,
  isDeleted: true,
  accountStatus: true,
  profile: { select: { bio_profile_image_url: true, profileUrl: true } },
  verification: { select: { isVerified: true } },
  datingProfile: { select: { headline: true, about: true } },
  businessProfile: { select: { businessName: true, description: true } },
} as const;

const metrics = {
  avatarMissingCount: 0,
  avatarLoadErrorCount: 0,
  avatarRenderCount: 0,
  connectionRequestFailures: {} as Record<string, number>,
};

export function getAuthorMetrics() {
  const total = metrics.avatarRenderCount + metrics.avatarMissingCount;
  const avatar_load_error_rate =
    total > 0 ? Number((metrics.avatarLoadErrorCount / total).toFixed(4)) : 0;
  return {
    avatar_missing_count: metrics.avatarMissingCount,
    avatar_load_error_count: metrics.avatarLoadErrorCount,
    avatar_render_count: metrics.avatarRenderCount,
    avatar_load_error_rate,
    connection_request_failures: { ...metrics.connectionRequestFailures },
  };
}

export function recordAvatarLoadError(input: { authorId?: string; uri?: string }) {
  metrics.avatarLoadErrorCount += 1;
  console.warn("[avatar] load_error_reported", {
    authorId: input.authorId ?? null,
    uri: input.uri ?? null,
    avatar_load_error_count: metrics.avatarLoadErrorCount,
  });
}

export function recordAvatarRender() {
  metrics.avatarRenderCount += 1;
}

export function recordConnectionRequestFailure(reason: string) {
  metrics.connectionRequestFailures[reason] = (metrics.connectionRequestFailures[reason] ?? 0) + 1;
  console.warn("[connections] request_failed", { reason, count: metrics.connectionRequestFailures[reason] });
}

function truncate(text: string | null | undefined, max = 140): string | null {
  if (!text) return null;
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

function displayName(row: AuthorRow): string {
  return row.fullName?.trim() || row.username?.trim() || "Member";
}

function headline(row: AuthorRow): string | null {
  return (
    row.datingProfile?.headline?.trim() ||
    row.businessProfile?.businessName?.trim() ||
    null
  );
}

function bioExcerpt(row: AuthorRow): string | null {
  return truncate(row.datingProfile?.about || row.businessProfile?.description || null, 160);
}

function canConnectWithRow(viewerId: string | undefined, row: AuthorRow): boolean {
  if (!viewerId) return false;
  if (viewerId === row.id) return false;
  if (row.isDeleted) return false;
  if (row.accountStatus !== "ACTIVE") return false;
  return true;
}

function noConnection(viewerId: string | undefined, row: AuthorRow): AuthorConnection {
  return { status: "NONE", requestId: null, canConnect: canConnectWithRow(viewerId, row) };
}

export async function batchConnectionStates(
  viewerId: string | undefined,
  authorIds: string[],
): Promise<Map<string, AuthorConnection>> {
  const map = new Map<string, AuthorConnection>();
  const unique = [...new Set(authorIds.filter(Boolean))];
  if (!viewerId || unique.length === 0) return map;

  const rows = await prisma.communityConnection.findMany({
    where: {
      OR: [
        { requesterId: viewerId, addresseeId: { in: unique } },
        { addresseeId: viewerId, requesterId: { in: unique } },
      ],
    },
    select: {
      id: true,
      requesterId: true,
      addresseeId: true,
      status: true,
    },
  });

  for (const row of rows) {
    const otherId = row.requesterId === viewerId ? row.addresseeId : row.requesterId;
    let status: ConnectionStatus = "NONE";
    if (row.status === "ACCEPTED") status = "CONNECTED";
    else if (row.status === "BLOCKED") status = "BLOCKED";
    else if (row.status === "PENDING") {
      status = row.requesterId === viewerId ? "PENDING_SENT" : "PENDING_RECEIVED";
    } else if (row.status === "DECLINED") {
      status = "NONE"; // declined means they can request again (service reopens)
    }

    // If multiple rows somehow exist, prefer the most restrictive/active one.
    const prev = map.get(otherId);
    const rank: Record<ConnectionStatus, number> = {
      NONE: 0,
      PENDING_SENT: 1,
      PENDING_RECEIVED: 2,
      CONNECTED: 3,
      BLOCKED: 4,
    };
    if (!prev || rank[status] >= rank[prev.status]) {
      const canConnect = status === "NONE";
      map.set(otherId, { status, requestId: row.id, canConnect });
    }
  }

  return map;
}

export async function getAuthorRows(authorIds: string[]): Promise<Map<string, AuthorRow>> {
  const unique = [...new Set(authorIds.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const rows = (await prisma.user.findMany({
    where: { id: { in: unique } },
    select: authorSelect,
  })) as unknown as AuthorRow[];
  return new Map(rows.map((r) => [r.id, r]));
}

export function buildAuthorSummary(
  row: AuthorRow,
  viewerId: string | undefined,
  connection?: AuthorConnection,
): AuthorSummary {
  const avatarUrl = resolveAvatarUrl(row);
  if (!avatarUrl) {
    metrics.avatarMissingCount += 1;
  } else {
    metrics.avatarRenderCount += 1;
  }

  const name = displayName(row);
  const conn = connection ?? noConnection(viewerId, row);
  // Never allow connecting to self / deleted / inactive / blocked.
  const safeConn: AuthorConnection = {
    ...conn,
    canConnect: conn.status === "NONE" ? canConnectWithRow(viewerId, row) : conn.canConnect,
  };
  if (viewerId && viewerId === row.id) {
    safeConn.status = "NONE";
    safeConn.requestId = null;
    safeConn.canConnect = false;
  }
  if (conn.status === "BLOCKED") {
    safeConn.canConnect = false;
  }

  return {
    id: row.id,
    displayName: name,
    avatarUrl,
    avatarVersion: row.avatarUpdatedAt ? row.avatarUpdatedAt.toISOString() : null,
    avatarFallbackInitials: avatarInitials(name),
    isVerified: row.verification?.isVerified === true,
    headline: headline(row),
    bioExcerpt: bioExcerpt(row),
    connection: safeConn,
  };
}

export async function getAuthorSummaries(
  viewerId: string | undefined,
  authorIds: string[],
): Promise<Map<string, AuthorSummary>> {
  const unique = [...new Set(authorIds.filter(Boolean))];
  const [rows, connections] = await Promise.all([
    getAuthorRows(unique),
    batchConnectionStates(viewerId, unique),
  ]);

  const out = new Map<string, AuthorSummary>();
  for (const id of unique) {
    const row = rows.get(id);
    if (!row) continue;
    out.set(id, buildAuthorSummary(row, viewerId, connections.get(id)));
  }
  return out;
}

export async function getAuthorSummary(
  viewerId: string | undefined,
  authorId: string,
): Promise<AuthorSummary | null> {
  const rows = await getAuthorRows([authorId]);
  const row = rows.get(authorId);
  if (!row) return null;
  const connections = await batchConnectionStates(viewerId, [authorId]);
  return buildAuthorSummary(row, viewerId, connections.get(authorId));
}
