import { prisma } from "../config/index.js";

export const isUserBlocked = async (userA: string, userB: string): Promise<boolean> => {
  const block = await prisma.userBlock.findFirst({
    where: {
      OR: [
        { blockerId: userA, blockedId: userB },
        { blockerId: userB, blockedId: userA },
      ],
    },
  });
  return !!block;
};

/** True only when both users have a mutual, currently-active dating match. */
export const areUsersMatched = async (userA: string, userB: string): Promise<boolean> => {
  const match = await prisma.userMatch.findFirst({
    where: {
      status: "MATCHED",
      OR: [
        { userId: userA, matchedId: userB },
        { userId: userB, matchedId: userA },
      ],
    },
    select: { id: true },
  });
  return Boolean(match);
};

/**
 * True when the two users have an accepted community connection in either
 * direction. This is the non-dating analogue of {@link areUsersMatched}: it is
 * what unlocks community chat and calls for friends, family, and business
 * contacts.
 */
export const areUsersConnected = async (userA: string, userB: string): Promise<boolean> => {
  const connection = await prisma.communityConnection.findFirst({
    where: {
      status: "ACCEPTED",
      OR: [
        { requesterId: userA, addresseeId: userB },
        { requesterId: userB, addresseeId: userA },
      ],
    },
    select: { id: true },
  });
  return Boolean(connection);
};

/**
 * The communication gate shared by messaging and calls: a dating match or an
 * accepted community connection. Blocking is checked separately by callers.
 */
export const canUsersCommunicate = async (userA: string, userB: string): Promise<boolean> => {
  if (await areUsersMatched(userA, userB)) return true;
  return areUsersConnected(userA, userB);
};
