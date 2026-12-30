/**
 * Daily Brief topics.
 *
 * A brief item belongs to exactly one topic. Ranking blends three things:
 *   1. explicit choices (favourite and muted topics from `BriefPreference`),
 *   2. what the member has actually done (swipes, videos, events, tours, ...),
 *   3. profile context (dating interests, location, tour intent).
 *
 * Behaviour arrives already aggregated and recency-weighted by the caller, so
 * everything here stays pure and unit-testable without a database.
 */

export const BRIEF_TOPICS = ["TRAVEL", "DATING", "COMMUNITY", "PROPERTY", "EVENTS"] as const;

export type BriefTopic = (typeof BRIEF_TOPICS)[number];

export function isBriefTopic(value: unknown): value is BriefTopic {
  return typeof value === "string" && (BRIEF_TOPICS as readonly string[]).includes(value);
}

export const TOPIC_LABELS: Record<BriefTopic, string> = {
  TRAVEL: "Travel",
  DATING: "Dating",
  COMMUNITY: "Community",
  PROPERTY: "Property",
  EVENTS: "Events",
};

/** Implicit signals collected for one recipient at fan-out time. */
export interface BriefSignals {
  /** Explicit topic choices. Empty means "no explicit choice". */
  topics: BriefTopic[];
  /** Topics the member never wants to see. */
  mutedTopics: BriefTopic[];
  /** Free-text interests from the dating profile (lower-cased by callers). */
  interests: string[];
  /** A location label such as "Accra" when the user has a fresh one. */
  locationName: string | null;
  /** Tour intent flags. */
  relocationInterest: boolean;
  casualDatingInterest: boolean;
  companionInterest: boolean;
  /**
   * Recency-weighted behaviour counts per topic, e.g. `{ DATING: 4 }` for a
   * member who swipes often. The caller decides how each action maps to a
   * topic and how old actions decay; this module only consumes the totals.
   */
  behavior: Partial<Record<BriefTopic, number>>;
}

export const EMPTY_SIGNALS: BriefSignals = {
  topics: [],
  mutedTopics: [],
  interests: [],
  locationName: null,
  relocationInterest: false,
  casualDatingInterest: false,
  companionInterest: false,
  behavior: {},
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

/** Interest text is weak evidence, so one topic can collect at most this many points from it. */
const MAX_INTEREST_SCORE = 3;
/** Behaviour is stronger, but a single habit must not drown out everything else. */
const MAX_BEHAVIOR_SCORE = 6;

/**
 * Implicit topic scores (0..n) derived from a member's signals. Each signal
 * adds weight so a member with several travel hints ranks travel higher than
 * one with a single hint. Explicit topics are handled by `rankBySignals`, not
 * here, so this stays purely about context and observed behaviour.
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
    if (topic && scores[topic] < MAX_INTEREST_SCORE) scores[topic] += 1;
  }

  for (const topic of BRIEF_TOPICS) {
    const count = signals.behavior[topic] ?? 0;
    if (count > 0) scores[topic] += Math.min(count, MAX_BEHAVIOR_SCORE);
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

  return scores;
}

/** Weight an explicitly chosen topic carries when ranking. */
const EXPLICIT_WEIGHT = 10;
/** How hard a muted topic is pushed down. Larger than any positive score. */
const MUTED_PENALTY = 100;

/** Final topic weights: explicit choices dominate, implicit signals fill in. */
export function topicWeights(signals: BriefSignals): Record<BriefTopic, number> {
  const weights = implicitTopicScores(signals);
  for (const topic of signals.topics) {
    weights[topic] += EXPLICIT_WEIGHT;
  }
  for (const topic of signals.mutedTopics) {
    weights[topic] -= MUTED_PENALTY;
  }
  return weights;
}

/**
 * Exponential decay for a behaviour event. A 30-day half-life means last
 * week's swipe counts for more than one from three months ago, without ever
 * discarding it entirely. Returns 0..1.
 */
export function recencyWeight(ageMs: number, halfLifeDays = 30): number {
  if (!Number.isFinite(ageMs) || ageMs <= 0) return 1;
  const halfLifeMs = halfLifeDays * 24 * 60 * 60 * 1000;
  return Math.pow(0.5, ageMs / halfLifeMs);
}

/**
 * Re-rank items for one recipient. Muted topics are always excluded — even when
 * that leaves nothing — so the member's explicit choice is honoured. The base
 * order is preserved as the tie-breaker, so a member with no signals (all
 * weights equal) sees exactly the original brief.
 */
export function rankBySignals<T extends { topic: BriefTopic }>(
  items: T[],
  signals: BriefSignals,
): T[] {
  const muted = new Set(signals.mutedTopics);
  const pool = items.filter((item) => !muted.has(item.topic));
  const weights = topicWeights(signals);
  return pool
    .map((item, index) => ({ item, index, weight: weights[item.topic] }))
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map(({ item }) => item);
}

/**
 * Keep the top `limit` items but avoid a wall of one topic: no topic may take
 * more than `maxPerTopic` of the first slots. Leftovers fill any remaining
 * space in their original order, so the result is never shorter than needed.
 */
export function diversifyRanked<T extends { topic: BriefTopic }>(
  items: T[],
  limit: number,
  maxPerTopic = 2,
): T[] {
  if (limit <= 0) return [];
  const picked: T[] = [];
  const overflow: T[] = [];
  const perTopic = new Map<BriefTopic, number>();

  for (const item of items) {
    if (picked.length >= limit) break;
    const count = perTopic.get(item.topic) ?? 0;
    if (count >= maxPerTopic) {
      overflow.push(item);
      continue;
    }
    perTopic.set(item.topic, count + 1);
    picked.push(item);
  }

  for (const item of overflow) {
    if (picked.length >= limit) break;
    picked.push(item);
  }
  return picked;
}

/** Convenience: rank, then diversify, then cap. */
export function rankItems<T extends { topic: BriefTopic }>(
  items: T[],
  signals: BriefSignals,
  limit?: number,
  maxPerTopic = 2,
): T[] {
  const ranked = rankBySignals(items, signals);
  return limit === undefined ? ranked : diversifyRanked(ranked, limit, maxPerTopic);
}

/**
 * Short, human explanation for why an item was chosen. Used in the in-app
 * brief and push payload. Returns null when nothing meaningful applies.
 */
export function reasonForItem(topic: BriefTopic, signals: BriefSignals): string | null {
  const label = TOPIC_LABELS[topic];
  if (signals.topics.includes(topic)) return `Because you follow ${label}`;

  const behavior = signals.behavior[topic] ?? 0;
  if (behavior >= 3) return `Because you've been active in ${label.toLowerCase()} lately`;
  if (behavior >= 1) return `Based on your recent ${label.toLowerCase()} activity`;

  if (signals.interests.some((interest) => topicForInterest(interest) === topic)) {
    return `Matches your interest in ${label.toLowerCase()}`;
  }
  if (topic === "DATING" && (signals.casualDatingInterest || signals.companionInterest)) {
    return "Because you're exploring dating";
  }
  if (signals.relocationInterest && (topic === "TRAVEL" || topic === "PROPERTY")) {
    return signals.locationName
      ? `Because you're planning a move${signals.locationName ? ` around ${signals.locationName}` : ""}`
      : "Because you're planning a move";
  }
  if (signals.locationName && (topic === "TRAVEL" || topic === "EVENTS")) {
    return `Picked for you near ${signals.locationName}`;
  }
  return null;
}
