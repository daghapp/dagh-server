import { pathToFileURL } from "node:url";
import { prisma } from "../src/config/prisma.js";
import { forumSeeds } from "../src/seed-data/forums.js";

/**
 * Idempotently create the default forums. Safe to re-run: existing slugs are
 * left untouched so admin edits are never overwritten.
 */
export async function seedForums() {
  let created = 0;

  for (const forum of forumSeeds) {
    const existing = await prisma.forum.findUnique({ where: { slug: forum.slug } });
    if (existing) continue;
    await prisma.forum.create({ data: forum });
    created += 1;
  }

  const total = await prisma.forum.count();
  console.log(
    `Created ${created} forum(s); ${forumSeeds.length - created} already present. Forums now: ${total}.`,
  );
  return { created, total };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seedForums()
    .catch((error) => {
      console.error("Forum seed failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
