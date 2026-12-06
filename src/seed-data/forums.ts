import type { Prisma } from "../../generated/prisma/client.js";

export const forumSeeds: Prisma.ForumCreateManyInput[] = [
  {
    slug: "general",
    name: "General Discussion",
    description: "Introductions, questions and everyday conversation for the diaspora community.",
  },
  {
    slug: "introductions",
    name: "Introductions",
    description: "New here? Introduce yourself and meet the community.",
  },
  {
    slug: "diaspora-living",
    name: "Diaspora Living",
    description: "Relocation, visas, housing and life between Ghana and abroad.",
  },
  {
    slug: "travel",
    name: "Travel & Itinerary",
    description: "Trip planning, tours and must-see places across Ghana.",
  },
  {
    slug: "dating",
    name: "Dating & Relationships",
    description: "Respectful conversations about connection and dating.",
  },
];
