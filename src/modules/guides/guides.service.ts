import { prisma } from "../../config/index.js";

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

async function uniqueSlug(base: string): Promise<string> {
  const root = slugify(base) || "guide";
  for (let i = 0; i < 20; i += 1) {
    const candidate = i === 0 ? root : `${root}-${i + 1}`;
    const exists = await prisma.contentGuide.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!exists) return candidate;
  }
  return `${root}-${Date.now().toString(36)}`;
}

export async function listGuides(category?: string, limit = 20, offset = 0) {
  const where = { isPublished: true, ...(category ? { category } : {}) };
  const [rows, total] = await Promise.all([
    prisma.contentGuide.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      select: {
        id: true,
        slug: true,
        title: true,
        category: true,
        summary: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.contentGuide.count({ where }),
  ]);
  return { rows, total };
}

export async function getGuide(idOrSlug: string) {
  return prisma.contentGuide.findFirst({
    where: { isPublished: true, OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
  });
}

export interface GuideInput {
  title?: string;
  category?: string;
  summary?: string;
  body?: string;
  slug?: string;
  isPublished?: boolean;
}

export async function adminCreateGuide(adminId: string, data: GuideInput) {
  if (!data.title || !data.category || !data.summary || !data.body) {
    throw new Error("title, category, summary and body are required");
  }
  const slug = data.slug ? slugify(data.slug) : await uniqueSlug(data.title);
  return prisma.contentGuide.create({
    data: {
      slug,
      title: data.title,
      category: data.category,
      summary: data.summary,
      body: data.body,
      isPublished: Boolean(data.isPublished),
      createdById: adminId,
    },
  });
}

export async function adminUpdateGuide(id: string, data: GuideInput) {
  const existing = await prisma.contentGuide.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new Error("Guide not found");
  return prisma.contentGuide.update({
    where: { id },
    data: {
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.category !== undefined ? { category: data.category } : {}),
      ...(data.summary !== undefined ? { summary: data.summary } : {}),
      ...(data.body !== undefined ? { body: data.body } : {}),
      ...(data.isPublished !== undefined ? { isPublished: data.isPublished } : {}),
    },
  });
}

export async function adminDeleteGuide(id: string) {
  const existing = await prisma.contentGuide.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new Error("Guide not found");
  await prisma.contentGuide.delete({ where: { id } });
}

export async function adminListGuides(limit = 50, offset = 0) {
  const [rows, total] = await Promise.all([
    prisma.contentGuide.findMany({ orderBy: { createdAt: "desc" }, take: limit, skip: offset }),
    prisma.contentGuide.count(),
  ]);
  return { rows, total };
}
