import { Prisma } from "../../../generated/prisma/client.js";
import type {
  CommunityConnection,
  CommunityConnectionStatus,
  CommunityRelationship,
} from "../../../generated/prisma/client.js";
import { prisma } from "../../config/index.js";
import { isUserBlocked } from "../../helpers/safety.js";
import { getContactMatches } from "../contacts/contacts.service.js";
import {
  getStreaksForConnections,
  type CommunityStreakSummary,
} from "./community-engagement-streak.service.js";

async function notifyConnectionEvent(input: {
  recipientUserId: string;
  actorUserId: string;
  actorName: string;
  connectionId: string;
  outcome: "REQUESTED" | "ACCEPTED";
}): Promise<void> {
  try {
    const isAccepted = input.outcome === "ACCEPTED";
    const title = isAccepted ? "Connection accepted" : "New connection request";
    const body = isAccepted
      ? `${input.actorName} accepted your connection request.`
      : `${input.actorName} wants to connect with you.`;
    await prisma.notificationOutbox.upsert({
      where: {
        eventType_aggregateId_recipientUserId: {
          eventType: "COMMUNITY_CONNECTION",
          aggregateId: `${input.connectionId}:${input.outcome}`,
          recipientUserId: input.recipientUserId,
        },
      },
      update: { status: "PENDING" },
      create: {
        eventType: "COMMUNITY_CONNECTION",
        aggregateId: `${input.connectionId}:${input.outcome}`,
        recipientUserId: input.recipientUserId,
        payload: {
          push: {
            type: "COMMUNITY_CONNECTION",
            title,
            body,
            connectionId: input.connectionId,
            actorUserId: input.actorUserId,
            outcome: input.outcome,
            route: "/community/connections",
            schemaVersion: "1",
          },
        },
      },
    });
  } catch (error) {
    console.error("[community-connections] failed to enqueue notification", error);
  }
}

async function getUserDisplayName(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { fullName: true, username: true },
  });
  return user?.fullName || user?.username || "Someone";
}

// ─────────────────────────────────────────
// COMMUNITY CONNECTIONS
//
// The non-dating social graph. A connection is requested by one member and
// accepted by the other; once ACCEPTED it unlocks community chat and calls for
// friends, family, and business contacts. Contact discovery never creates a
// connection on its own.
// ─────────────────────────────────────────

export const COMMUNITY_RELATIONSHIPS = [
  "FRIEND",
  "FAMILY",
  "BUSINESS",
  "OTHER",
] as const satisfies readonly CommunityRelationship[];

export function isCommunityRelationship(value: unknown): value is CommunityRelationship {
  return (
    typeof value === "string" && (COMMUNITY_RELATIONSHIPS as readonly string[]).includes(value)
  );
}

export const CONNECTION_STATUSES = ["PENDING", "ACCEPTED", "DECLINED", "BLOCKED"] as const;

export function isConnectionStatus(value: unknown): value is CommunityConnectionStatus {
  return typeof value === "string" && (CONNECTION_STATUSES as readonly string[]).includes(value);
}

const connectionUserSelect = {
  id: true,
  fullName: true,
  username: true,
  profileImageUrl: true,
  profile: { select: { bio_profile_image_url: true, profileUrl: true } },
} as const;

type ConnectionUser = Prisma.UserGetPayload<{ select: typeof connectionUserSelect }>;

function toPublicUser(user: ConnectionUser) {
  return {
    userId: user.id,
    name: user.fullName,
    username: user.username,
    avatarUrl:
      user.profile?.bio_profile_image_url ||
      user.profile?.profileUrl ||
      user.profileImageUrl ||
      null,
  };
}

function pairWhere(userA: string, userB: string): Prisma.CommunityConnectionWhereInput {
  return {
    OR: [
      { requesterId: userA, addresseeId: userB },
      { requesterId: userB, addresseeId: userA },
    ],
  };
}

export type ConnectionView = {
  id: string;
  status: CommunityConnectionStatus;
  relationship: CommunityRelationship;
  direction: "OUTGOING" | "INCOMING";
  requestedAt: Date;
  respondedAt: Date | null;
  user: ReturnType<typeof toPublicUser>;
  streak: CommunityStreakSummary | null;
};

function toView(
  row: CommunityConnection & { requester: ConnectionUser; addressee: ConnectionUser },
  userId: string,
  streak: CommunityStreakSummary | null = null,
): ConnectionView {
  const outgoing = row.requesterId === userId;
  return {
    id: row.id,
    status: row.status,
    relationship: row.relationship,
    direction: outgoing ? "OUTGOING" : "INCOMING",
    requestedAt: row.requestedAt,
    respondedAt: row.respondedAt,
    user: toPublicUser(outgoing ? row.addressee : row.requester),
    streak,
  };
}

/**
 * Request a connection. If the other member already has a pending request to
 * us, the two intents are merged and the connection is accepted immediately.
 * A previously declined request is reopened.
 */
export async function requestConnection(
  userId: string,
  targetId: string,
  relationship: CommunityRelationship = "OTHER",
): Promise<{
  connection: ConnectionView;
  outcome: "REQUESTED" | "ACCEPTED" | "ALREADY_CONNECTED" | "ALREADY_REQUESTED";
}> {
  if (userId === targetId) throw new Error("CANNOT_CONNECT_TO_SELF");

  const target = await prisma.user.findUnique({
    where: { id: targetId },
    select: { id: true, isDeleted: true, accountStatus: true },
  });
  if (!target || target.isDeleted || target.accountStatus !== "ACTIVE") {
    throw new Error("TARGET_NOT_FOUND");
  }
  if (await isUserBlocked(userId, targetId)) throw new Error("USER_BLOCKED");

  const existing = await prisma.communityConnection.findFirst({
    where: pairWhere(userId, targetId),
  });

  if (existing) {
    if (existing.status === "ACCEPTED") {
      return { connection: await viewById(existing.id, userId), outcome: "ALREADY_CONNECTED" };
    }
    if (existing.status === "BLOCKED") throw new Error("USER_BLOCKED");

    if (existing.status === "PENDING") {
      // Mutual intent: the other side already asked, so accept now.
      if (existing.requesterId === targetId) {
        const accepted = await prisma.communityConnection.update({
          where: { id: existing.id },
          data: { status: "ACCEPTED", relationship, respondedAt: new Date() },
        });
        const actorName = await getUserDisplayName(userId);
        await notifyConnectionEvent({
          recipientUserId: targetId,
          actorUserId: userId,
          actorName,
          connectionId: accepted.id,
          outcome: "ACCEPTED",
        });
        return { connection: await viewById(accepted.id, userId), outcome: "ACCEPTED" };
      }
      return { connection: await viewById(existing.id, userId), outcome: "ALREADY_REQUESTED" };
    }

    // Declined earlier: reopen with the latest intent.
    const reopened = await prisma.communityConnection.update({
      where: { id: existing.id },
      data: {
        requesterId: userId,
        addresseeId: targetId,
        status: "PENDING",
        relationship,
        requestedAt: new Date(),
        respondedAt: null,
      },
    });
    const actorName = await getUserDisplayName(userId);
    await notifyConnectionEvent({
      recipientUserId: targetId,
      actorUserId: userId,
      actorName,
      connectionId: reopened.id,
      outcome: "REQUESTED",
    });
    return { connection: await viewById(reopened.id, userId), outcome: "REQUESTED" };
  }

  try {
    const created = await prisma.communityConnection.create({
      data: { requesterId: userId, addresseeId: targetId, relationship },
    });
    const actorName = await getUserDisplayName(userId);
    await notifyConnectionEvent({
      recipientUserId: targetId,
      actorUserId: userId,
      actorName,
      connectionId: created.id,
      outcome: "REQUESTED",
    });
    return { connection: await viewById(created.id, userId), outcome: "REQUESTED" };
  } catch (error) {
    // Lost a race with the other direction: resolve to whatever exists now.
    if ((error as { code?: string }).code === "P2002") {
      const current = await prisma.communityConnection.findFirst({
        where: pairWhere(userId, targetId),
      });
      if (current) {
        return {
          connection: await viewById(current.id, userId),
          outcome: current.status === "ACCEPTED" ? "ALREADY_CONNECTED" : "ALREADY_REQUESTED",
        };
      }
    }
    throw error;
  }
}

async function viewById(id: string, userId: string): Promise<ConnectionView> {
  const row = await prisma.communityConnection.findUniqueOrThrow({
    where: { id },
    include: {
      requester: { select: connectionUserSelect },
      addressee: { select: connectionUserSelect },
    },
  });
  const streakMap =
    row.status === "ACCEPTED" ? await getStreaksForConnections(userId, [row.id]) : new Map();
  return toView(row, userId, streakMap.get(row.id) ?? null);
}

/** Accept or decline a pending request addressed to this member. */
export async function respondToConnection(
  userId: string,
  connectionId: string,
  accept: boolean,
  relationship?: CommunityRelationship,
): Promise<ConnectionView> {
  const row = await prisma.communityConnection.findUnique({ where: { id: connectionId } });
  if (!row || row.addresseeId !== userId) throw new Error("CONNECTION_NOT_FOUND");
  if (row.status !== "PENDING") throw new Error("CONNECTION_NOT_PENDING");

  await prisma.communityConnection.update({
    where: { id: connectionId },
    data: {
      status: accept ? "ACCEPTED" : "DECLINED",
      respondedAt: new Date(),
      ...(relationship ? { relationship } : {}),
    },
  });

  if (accept) {
    const actorName = await getUserDisplayName(userId);
    await notifyConnectionEvent({
      recipientUserId: row.requesterId,
      actorUserId: userId,
      actorName,
      connectionId,
      outcome: "ACCEPTED",
    });
  }

  return viewById(connectionId, userId);
}

/** Accepted connections, or every connection when no status is given. */
export async function listConnections(
  userId: string,
  status?: CommunityConnectionStatus,
): Promise<ConnectionView[]> {
  const rows = await prisma.communityConnection.findMany({
    where: {
      OR: [{ requesterId: userId }, { addresseeId: userId }],
      ...(status ? { status } : {}),
    },
    orderBy: { requestedAt: "desc" },
    include: {
      requester: { select: connectionUserSelect },
      addressee: { select: connectionUserSelect },
    },
  });
  const acceptedIds = rows.filter((row) => row.status === "ACCEPTED").map((row) => row.id);
  const streaks = await getStreaksForConnections(userId, acceptedIds);
  return rows.map((row) => toView(row, userId, streaks.get(row.id) ?? null));
}

/** Remove a connection (either side may). Returns false when it isn't theirs. */
export async function removeConnection(userId: string, connectionId: string): Promise<boolean> {
  const result = await prisma.communityConnection.deleteMany({
    where: {
      id: connectionId,
      OR: [{ requesterId: userId }, { addresseeId: userId }],
    },
  });
  return result.count > 0;
}

export type CommunityContact = {
  userId: string;
  name: string | null;
  phoneNumber: string | null;
  avatarUrl: string | null;
  connectionId: string | null;
  status: CommunityConnectionStatus | null;
  relationship: CommunityRelationship | null;
  direction: "OUTGOING" | "INCOMING" | null;
  canChat: boolean;
};

/**
 * People from the member's phonebook who are on the app, without any dating
 * fields. Each entry reports the current connection state so the app can show
 * "Connect", "Requested", "Accept", or "Start Chat".
 */
export async function discoverContacts(userId: string): Promise<CommunityContact[]> {
  const matches = await getContactMatches(userId);
  const ids = matches.map((match) => match.userId);

  const connections = ids.length
    ? await prisma.communityConnection.findMany({
        where: {
          OR: [
            { requesterId: userId, addresseeId: { in: ids } },
            { addresseeId: userId, requesterId: { in: ids } },
          ],
        },
      })
    : [];

  const byOther = new Map<string, CommunityConnection>();
  for (const row of connections) {
    byOther.set(row.requesterId === userId ? row.addresseeId : row.requesterId, row);
  }

  return matches.map((match) => {
    const connection = byOther.get(match.userId) ?? null;
    return {
      userId: match.userId,
      name: match.name,
      phoneNumber: match.phoneNumber,
      avatarUrl: match.profileImageUrl,
      // Deliberately no dating profile, headline, or match fields.
      connectionId: connection?.id ?? null,
      status: connection?.status ?? null,
      relationship: connection?.relationship ?? null,
      direction: connection ? (connection.requesterId === userId ? "OUTGOING" : "INCOMING") : null,
      canChat: connection?.status === "ACCEPTED",
    };
  });
}
