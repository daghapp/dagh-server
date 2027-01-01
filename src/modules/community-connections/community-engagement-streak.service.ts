import { prisma } from "../../config/index.js";

export type CommunityStreakSummary = {
  connectionId: string;
  currentStreakDays: number;
  longestStreakDays: number;
  lastMutualDate: string | null;
  isAtRisk: boolean;
  myActionToday: boolean;
  otherActionToday: boolean;
};

function utcDay(date = new Date()): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function dayString(date: Date | null | undefined): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

function sameDay(a: Date | null | undefined, b: Date): boolean {
  return !!a && a.getTime() === b.getTime();
}

function previousDay(day: Date): Date {
  return new Date(day.getTime() - 24 * 60 * 60 * 1000);
}

function normalizePair(userId: string, otherUserId: string): { userAId: string; userBId: string } {
  return userId < otherUserId
    ? { userAId: userId, userBId: otherUserId }
    : { userAId: otherUserId, userBId: userId };
}

async function findAcceptedConnection(userId: string, otherUserId: string) {
  return prisma.communityConnection.findFirst({
    where: {
      status: "ACCEPTED",
      OR: [
        { requesterId: userId, addresseeId: otherUserId },
        { requesterId: otherUserId, addresseeId: userId },
      ],
    },
    select: { id: true, requesterId: true, addresseeId: true },
  });
}

function summarizeStreak(
  row: {
    connectionId: string;
    currentStreakDays: number;
    longestStreakDays: number;
    lastMutualDate: Date | null;
    lastActionDateByA: Date | null;
    lastActionDateByB: Date | null;
    userAId: string;
    userBId: string;
  },
  userId: string,
  today = utcDay(),
): CommunityStreakSummary {
  const isA = row.userAId === userId;
  const myActionToday = sameDay(isA ? row.lastActionDateByA : row.lastActionDateByB, today);
  const otherActionToday = sameDay(isA ? row.lastActionDateByB : row.lastActionDateByA, today);
  const lastMutual = row.lastMutualDate;
  const isAtRisk =
    row.currentStreakDays > 0 &&
    !sameDay(lastMutual, today) &&
    // streak is still alive (yesterday was mutual) but today not completed yet
    sameDay(lastMutual, previousDay(today)) &&
    myActionToday !== otherActionToday;

  return {
    connectionId: row.connectionId,
    currentStreakDays: row.currentStreakDays,
    longestStreakDays: row.longestStreakDays,
    lastMutualDate: dayString(row.lastMutualDate),
    isAtRisk,
    myActionToday,
    otherActionToday,
  };
}

/**
 * Record a qualifying community engagement (message/call) by `userId` toward `otherUserId`.
 * Only counts for ACCEPTED community connections. Idempotent per user/day.
 */
export async function recordCommunityEngagement(
  userId: string,
  otherUserId: string,
  at = new Date(),
): Promise<CommunityStreakSummary | null> {
  if (!userId || !otherUserId || userId === otherUserId) return null;

  const connection = await findAcceptedConnection(userId, otherUserId);
  if (!connection) return null;

  const today = utcDay(at);
  const yesterday = previousDay(today);
  const { userAId, userBId } = normalizePair(connection.requesterId, connection.addresseeId);
  const actedIsA = userId === userAId;

  const row = await prisma.$transaction(async (tx) => {
    const existing = await tx.communityEngagementStreak.findUnique({
      where: { connectionId: connection.id },
    });

    const base =
      existing ??
      (await tx.communityEngagementStreak.create({
        data: {
          connectionId: connection.id,
          userAId,
          userBId,
          currentStreakDays: 0,
          longestStreakDays: 0,
        },
      }));

    const lastActionDateByA = actedIsA ? today : base.lastActionDateByA;
    const lastActionDateByB = actedIsA ? base.lastActionDateByB : today;

    const aActedToday = sameDay(lastActionDateByA, today);
    const bActedToday = sameDay(lastActionDateByB, today);
    const mutualToday = aActedToday && bActedToday;

    let currentStreakDays = base.currentStreakDays;
    let longestStreakDays = base.longestStreakDays;
    let lastMutualDate = base.lastMutualDate;
    let startedAt = base.startedAt;

    // If the last mutual day is older than yesterday, the streak has lapsed.
    if (lastMutualDate && lastMutualDate.getTime() < yesterday.getTime()) {
      currentStreakDays = 0;
      startedAt = null;
    }

    if (mutualToday && !sameDay(lastMutualDate, today)) {
      if (sameDay(lastMutualDate, yesterday)) {
        // Consecutive mutual day: increment (or start at 1 on the second day).
        currentStreakDays = Math.max(currentStreakDays, 0) + 1;
        if (!startedAt) startedAt = at;
        longestStreakDays = Math.max(longestStreakDays, currentStreakDays);
      } else {
        // First mutual day establishes the baseline; streak only starts after
        // a consecutive mutual day, so day-1 chat doesn't create a streak.
        currentStreakDays = 0;
        startedAt = null;
      }
      lastMutualDate = today;
    }

    return tx.communityEngagementStreak.update({
      where: { id: base.id },
      data: {
        lastActionDateByA,
        lastActionDateByB,
        lastMutualDate,
        currentStreakDays,
        longestStreakDays,
        startedAt,
      },
    });
  });

  return summarizeStreak(row, userId, today);
}

export async function getConnectionStreak(
  userId: string,
  connectionId: string,
): Promise<CommunityStreakSummary | null> {
  const connection = await prisma.communityConnection.findFirst({
    where: {
      id: connectionId,
      status: "ACCEPTED",
      OR: [{ requesterId: userId }, { addresseeId: userId }],
    },
    select: { id: true, requesterId: true, addresseeId: true },
  });
  if (!connection) return null;

  const { userAId, userBId } = normalizePair(connection.requesterId, connection.addresseeId);
  const row = await prisma.communityEngagementStreak.findUnique({ where: { connectionId } });
  if (!row) {
    return {
      connectionId,
      currentStreakDays: 0,
      longestStreakDays: 0,
      lastMutualDate: null,
      isAtRisk: false,
      myActionToday: false,
      otherActionToday: false,
    };
  }
  // Ensure normalized pair in response context (row has it).
  void userAId;
  void userBId;
  return summarizeStreak(row, userId);
}

export async function getStreaksForConnections(
  userId: string,
  connectionIds: string[],
): Promise<Map<string, CommunityStreakSummary>> {
  if (connectionIds.length === 0) return new Map();
  const rows = await prisma.communityEngagementStreak.findMany({
    where: { connectionId: { in: connectionIds } },
  });
  const today = utcDay();
  const map = new Map<string, CommunityStreakSummary>();
  for (const row of rows) map.set(row.connectionId, summarizeStreak(row, userId, today));
  return map;
}
