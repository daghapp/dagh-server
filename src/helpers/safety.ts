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
