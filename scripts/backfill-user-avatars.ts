import { pathToFileURL } from "node:url";
import { prisma } from "../src/config/index.js";

type Args = {
  checkUrls: boolean;
  limit?: number;
};

function parseArgs(argv: string[]): Args {
  const args: Args = { checkUrls: argv.includes("--check-urls") };
  const limitArg = argv.find((a) => a.startsWith("--limit="));
  if (limitArg) {
    const n = Number(limitArg.slice("--limit=".length));
    if (Number.isFinite(n) && n > 0) args.limit = Math.floor(n);
  }
  return args;
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

async function isDeadUrl(url: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, { method: "HEAD", signal: controller.signal, redirect: "follow" });
    clearTimeout(timeout);
    if (res.status === 405) {
      const controller2 = new AbortController();
      const timeout2 = setTimeout(() => controller2.abort(), 8000);
      const res2 = await fetch(url, { method: "GET", signal: controller2.signal, redirect: "follow" });
      clearTimeout(timeout2);
      return res2.status === 404 || res2.status === 410;
    }
    return res.status === 404 || res.status === 410;
  } catch {
    // Network errors are not proof of a dead URL; do not delete.
    return false;
  }
}

export async function backfillUserAvatars(argv = process.argv.slice(2)) {
  const { checkUrls, limit } = parseArgs(argv);
  const users = await prisma.user.findMany({
    where: { isDeleted: false },
    select: {
      id: true,
      profileImageUrl: true,
      avatarKey: true,
      avatarUpdatedAt: true,
      profile: { select: { bio_profile_image_url: true, profileUrl: true } },
    },
    ...(limit ? { take: limit } : {}),
    orderBy: { createdAt: "asc" },
  });

  let backfilled = 0;
  let clearedDead = 0;
  let missing = 0;
  let alreadySet = 0;

  for (const user of users) {
    const currentKey = user.avatarKey?.trim() || null;

    if (currentKey) {
      // Audit dead/invalid keys.
      const invalid = currentKey.length === 0;
      const dead = !invalid && checkUrls && isHttpUrl(currentKey) ? await isDeadUrl(currentKey) : false;
      if (invalid || dead) {
        await prisma.user.update({
          where: { id: user.id },
          data: { avatarKey: null, avatarUpdatedAt: new Date() },
        });
        clearedDead += 1;
        console.log(`[avatars] cleared dead/invalid avatar_key user=${user.id} reason=${invalid ? "empty" : "http_404"}`);
        continue;
      }
      alreadySet += 1;
      continue;
    }

    const fallback =
      user.profileImageUrl?.trim() ||
      user.profile?.bio_profile_image_url?.trim() ||
      user.profile?.profileUrl?.trim() ||
      null;

    if (!fallback) {
      missing += 1;
      continue;
    }

    if (checkUrls && isHttpUrl(fallback) && (await isDeadUrl(fallback))) {
      missing += 1;
      console.log(`[avatars] skipped dead fallback URL user=${user.id}`);
      continue;
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        avatarKey: fallback,
        avatarUpdatedAt: user.avatarUpdatedAt ?? new Date(),
      },
    });
    backfilled += 1;
  }

  console.log(
    JSON.stringify(
      {
        scanned: users.length,
        backfilled,
        alreadySet,
        clearedDead,
        missing,
        checkUrls,
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  backfillUserAvatars()
    .catch((error) => {
      console.error("[avatars] backfill failed", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
