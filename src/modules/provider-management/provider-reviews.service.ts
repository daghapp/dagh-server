import { prisma } from "../../config/index.js";

export interface ReviewInput {
  rating: number;
  body?: string | null;
}

/**
 * Creates or replaces a member's review of a provider, then recomputes the
 * provider's aggregate rating from the review rows.
 *
 * The aggregate is derived, never incremented: an increment cannot survive an
 * edit (a 5 changed to a 2) or a delete, and the displayed rating would drift
 * away from the reviews it claims to summarise.
 */
export async function upsertReview(
  providerId: string,
  authorId: string,
  input: ReviewInput,
) {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    throw new Error("rating must be an integer between 1 and 5");
  }

  const provider = await prisma.provider.findUnique({
    where: { provider_id: providerId },
    select: { provider_id: true },
  });
  if (!provider) throw new Error("Provider not found");

  const review = await prisma.providerReview.upsert({
    where: { providerId_authorId: { providerId, authorId } },
    update: { rating: input.rating, body: input.body ?? null },
    create: { providerId, authorId, rating: input.rating, body: input.body ?? null },
  });

  await recomputeProviderRating(providerId);
  return review;
}

export async function deleteReview(providerId: string, authorId: string) {
  const deleted = await prisma.providerReview.deleteMany({ where: { providerId, authorId } });
  if (deleted.count === 0) return false;
  await recomputeProviderRating(providerId);
  return true;
}

export async function listReviews(providerId: string, limit = 20, offset = 0) {
  const where = { providerId };
  const [rows, total] = await Promise.all([
    prisma.providerReview.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      include: { author: { select: { id: true, fullName: true, profileImageUrl: true } } },
    }),
    prisma.providerReview.count({ where }),
  ]);
  return { rows, total };
}

/** Recomputes avg_rating / review_count from the review table. */
export async function recomputeProviderRating(providerId: string) {
  const agg = await prisma.providerReview.aggregate({
    where: { providerId },
    _avg: { rating: true },
    _count: { _all: true },
  });
  return prisma.provider.update({
    where: { provider_id: providerId },
    data: {
      avg_rating: agg._avg.rating ?? 0,
      review_count: agg._count._all,
    },
  });
}
