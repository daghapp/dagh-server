import { describe, expect, it } from "vitest";
import {
  EMPTY_SIGNALS,
  diversifyRanked,
  implicitTopicScores,
  rankBySignals,
  rankItems,
  reasonForItem,
  recencyWeight,
  topicForInterest,
  topicWeights,
  type BriefSignals,
  type BriefTopic,
} from "../src/modules/daily-brief/brief-topics.js";

function signals(overrides: Partial<BriefSignals> = {}): BriefSignals {
  return { ...EMPTY_SIGNALS, ...overrides };
}

const ITEMS: Array<{ id: string; topic: BriefTopic }> = [
  { id: "t", topic: "TRAVEL" },
  { id: "d", topic: "DATING" },
  { id: "c", topic: "COMMUNITY" },
  { id: "p", topic: "PROPERTY" },
  { id: "e", topic: "EVENTS" },
];

describe("topicForInterest", () => {
  it("maps free-text interests onto topics", () => {
    expect(topicForInterest("travel")).toBe("TRAVEL");
    expect(topicForInterest("Beach hikes")).toBe("TRAVEL");
    expect(topicForInterest("real estate")).toBe("PROPERTY");
    expect(topicForInterest("live music")).toBe("EVENTS");
    expect(topicForInterest("volunteering")).toBe("COMMUNITY");
    expect(topicForInterest("nothing relevant")).toBeNull();
  });
});

describe("implicitTopicScores", () => {
  it("scores nothing for a member with no signals", () => {
    const scores = implicitTopicScores(signals());
    expect(Object.values(scores).every((value) => value === 0)).toBe(true);
  });

  it("weights dating intent and interests", () => {
    const scores = implicitTopicScores(
      signals({ interests: ["travel", "adventure"], casualDatingInterest: true }),
    );
    expect(scores.TRAVEL).toBe(2);
    expect(scores.DATING).toBe(2);
  });
});

describe("topicWeights", () => {
  it("lets explicit choices dominate implicit signals", () => {
    const weights = topicWeights(
      signals({ interests: ["travel", "travel", "travel"], topics: ["PROPERTY"] }),
    );
    expect(weights.PROPERTY).toBeGreaterThan(weights.TRAVEL);
  });
});

describe("rankBySignals", () => {
  it("preserves the base order when there are no signals", () => {
    expect(rankBySignals(ITEMS, signals()).map((item) => item.id)).toEqual([
      "t",
      "d",
      "c",
      "p",
      "e",
    ]);
  });

  it("hoists an explicitly chosen topic to the front", () => {
    const ranked = rankBySignals(ITEMS, signals({ topics: ["EVENTS"] }));
    expect(ranked[0].id).toBe("e");
  });

  it("re-ranks on implicit interests when no topics are chosen", () => {
    const ranked = rankBySignals(ITEMS, signals({ interests: ["property", "rent"] }));
    expect(ranked[0].id).toBe("p");
  });

  it("does not mutate the input array", () => {
    const copy = [...ITEMS];
    rankBySignals(ITEMS, signals({ topics: ["DATING"] }));
    expect(ITEMS).toEqual(copy);
  });

  it("lifts topics the member has actually engaged with", () => {
    const ranked = rankBySignals(ITEMS, signals({ behavior: { PROPERTY: 4 } }));
    expect(ranked[0].id).toBe("p");
  });

  it("drops muted topics when other items exist", () => {
    const ranked = rankBySignals(ITEMS, signals({ mutedTopics: ["TRAVEL"] }));
    expect(ranked.map((item) => item.id)).not.toContain("t");
  });

  it("never backfills muted topics, even when every item is muted", () => {
    const ranked = rankBySignals(
      ITEMS,
      signals({ mutedTopics: ["TRAVEL", "DATING", "COMMUNITY", "PROPERTY", "EVENTS"] }),
    );
    expect(ranked).toEqual([]);
  });
});

describe("recencyWeight", () => {
  it("halves every half-life and never discards an event", () => {
    const day = 24 * 60 * 60 * 1000;
    expect(recencyWeight(0)).toBe(1);
    expect(recencyWeight(30 * day)).toBeCloseTo(0.5);
    expect(recencyWeight(60 * day)).toBeCloseTo(0.25);
    expect(recencyWeight(365 * day)).toBeGreaterThan(0);
  });
});

describe("diversifyRanked", () => {
  const items: Array<{ id: string; topic: BriefTopic }> = [
    { id: "t1", topic: "TRAVEL" },
    { id: "t2", topic: "TRAVEL" },
    { id: "t3", topic: "TRAVEL" },
    { id: "d1", topic: "DATING" },
  ];

  it("caps one topic and backfills with the next best", () => {
    expect(diversifyRanked(items, 3, 2).map((item) => item.id)).toEqual(["t1", "t2", "d1"]);
  });

  it("still fills the limit when every item shares a topic", () => {
    const travelOnly = items.filter((item) => item.topic === "TRAVEL");
    expect(diversifyRanked(travelOnly, 3, 1).map((item) => item.id)).toEqual(["t1", "t2", "t3"]);
  });

  it("is applied by rankItems", () => {
    const ranked = rankItems(items, signals({ topics: ["TRAVEL"] }), 2);
    expect(ranked).toHaveLength(2);
  });
});

describe("reasonForItem", () => {
  it("explains explicit, behavioural, interest, intent, and location picks", () => {
    expect(reasonForItem("EVENTS", signals({ topics: ["EVENTS"] }))).toBe(
      "Because you follow Events",
    );
    expect(reasonForItem("TRAVEL", signals({ behavior: { TRAVEL: 3 } }))).toBe(
      "Because you've been active in travel lately",
    );
    expect(reasonForItem("TRAVEL", signals({ behavior: { TRAVEL: 1 } }))).toBe(
      "Based on your recent travel activity",
    );
    expect(reasonForItem("PROPERTY", signals({ interests: ["real estate"] }))).toBe(
      "Matches your interest in property",
    );
    expect(reasonForItem("DATING", signals({ casualDatingInterest: true }))).toBe(
      "Because you're exploring dating",
    );
    expect(reasonForItem("TRAVEL", signals({ locationName: "Accra" }))).toBe(
      "Picked for you near Accra",
    );
    expect(reasonForItem("COMMUNITY", signals())).toBeNull();
  });
});
