import { describe, expect, it } from "vitest";
import {
  EMPTY_SIGNALS,
  implicitTopicScores,
  rankBySignals,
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
});
