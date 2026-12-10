/**
 * Daily Brief topics.
 *
 * A brief item belongs to exactly one topic. Explicit topic choices (from
 * `BriefPreference`) rank above everything; when a member has no explicit
 * choice we fall back to implicit signals already in the schema (dating
 * interests, discovery location, tour intent, membership tier).
 *
 * Everything here is pure so it can be unit tested without a database.
 */

export const BRIEF_TOPICS = ["TRAVEL", "DATING", "COMMUNITY", "PROPERTY", "EVENTS"] as const;

export type BriefTopic = (typeof BRIEF_TOPICS)[number];

export function isBriefTopic(value: unknown): value is BriefTopic {
  return typeof value === "string" && (BRIEF_TOPICS as readonly string[]).includes(value);
}

/** Implicit signals collected for one recipient at fan-out time. */
export interface BriefSignals {
  /** Explicit topic choices. Empty means "no explicit choice". */
  topics: BriefTopic[];
  /** Free-text interests from the dating profile (lower-cased by callers). */
  interests: string[];
  /** A location label such as "Accra" when the user has a fresh one. */
  locationName: string | null;
  /** Tour intent flags. */
  relocationInterest: boolean;
  casualDatingInterest: boolean;
  companionInterest: boolean;
  /** Effective membership tier code (resolved via getEffectiveAccess). */
  tierCode: string;
}

export const EMPTY_SIGNALS: BriefSignals = {
  topics: [],
  interests: [],
  locationName: null,
  relocationInterest: false,
  casualDatingInterest: false,
  companionInterest: false,
  tierCode: "FREE",
};

const INTEREST_TOPICS: Array<{ match: RegExp; topic: BriefTopic }> = [
  { match: /travel|trip|tour|adventure|explore|beach|hike|nature|scenic/, topic: "TRAVEL" },
  { match: /dating|relationship|romance|love|partner|friendship/, topic: "DATING" },
  { match: /community|volunteer|charity|crowdfunding|give|social|meetup/, topic: "COMMUNITY" },
  { match: /property|housing|real ?estate|rent|apartment|land|invest/, topic: "PROPERTY" },
  { match: /event|webinar|music|festival|concert|workshop|conference/, topic: "EVENTS" },
];

/**
 * Turn a free-text interest into a topic, or null when it matches nothing.
 * Kept deliberately broad: an interest is a weak signal, so a loose match is
 * better than dropping it.
 */
export function topicForInterest(interest: string): BriefTopic | null {
  const text = interest.toLowerCase();
  for (const { match, topic } of INTEREST_TOPICS) {
    if (match.test(text)) return topic;
  }
  return null;
}

/**
 * Implicit topic scores (0..n) derived from a member's signals. Each signal
 * adds weight so a member with several travel hints ranks travel higher than
 * one with a single hint. Explicit topics are handled by `rankBySignals`, not
 * here, so this stays purely about behaviour we observed.
 */
export function implicitTopicScores(signals: BriefSignals): Record<BriefTopic, number> {
  const scores: Record<BriefTopic, number> = {
    TRAVEL: 0,
    DATING: 0,
    COMMUNITY: 0,
    PROPERTY: 0,
    EVENTS: 0,
  };

  for (const interest of signals.interests) {
    const topic = topicForInterest(interest);
    if (topic) scores[topic] += 1;
  }

  if (signals.relocationInterest) {
    scores.TRAVEL += 1;
    scores.PROPERTY += 1;
  }
  if (signals.casualDatingInterest) scores.DATING += 2;
  if (signals.companionInterest) scores.DATING += 1;

  // A freshly known location hints at travel/events interest locally.
  if (signals.locationName) {
    scores.TRAVEL += 1;
    scores.EVENTS += 1;
  }

  // Paid tiers lean toward travel/property (higher-intent purchases).
  if (signals.tierCode && signals.tierCode !== "FREE") scores.TRAVEL += 1;

  return scores;
}

/** Weight an explicitly chosen topic carries when ranking. */
const EXPLICIT_WEIGHT = 10;

/** Final topic weights: explicit choices dominate, implicit signals fill in. */
export function topicWeights(signals: BriefSignals): Record<BriefTopic, number> {
  const weights = implicitTopicScores(signals);
  for (const topic of signals.topics) {
    weights[topic] += EXPLICIT_WEIGHT;
  }
  return weights;
}

/**
 * Re-rank items for one recipient. The base order is preserved as the
 * tie-breaker, so a member with no signals (all weights equal) sees exactly
 * the original brief.
 */
export function rankBySignals<T extends { topic: BriefTopic }>(
  items: T[],
  signals: BriefSignals,
): T[] {
  const weights = topicWeights(signals);
  return items
    .map((item, index) => ({ item, index, weight: weights[item.topic] }))
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map(({ item }) => item);
}
