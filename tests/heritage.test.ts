import { describe, expect, it } from "vitest";
import {
  HERITAGE_CATALOG,
  normalizeDiasporaRoot,
  normalizeGhanaianHeritage,
  normalizeHeritageIdentity,
} from "../src/helpers/heritage.js";

describe("heritage normalization", () => {
  it("accepts catalog values regardless of casing or separators", () => {
    expect(normalizeHeritageIdentity("open to all")).toBe("OPEN_TO_ALL");
    expect(normalizeHeritageIdentity("African-Diaspora")).toBe("AFRICAN_DIASPORA");
    expect(normalizeGhanaianHeritage("ga adangbe")).toBe("GA_ADANGME");
    expect(normalizeDiasporaRoot("black british")).toBe("BLACK_BRITISH");
  });

  it("maps common labels and aliases", () => {
    expect(normalizeHeritageIdentity("any")).toBe("OPEN_TO_ALL");
    expect(normalizeGhanaianHeritage("Ashanti")).toBe("ASANTE");
    expect(normalizeGhanaianHeritage("Dagomba")).toBe("MOLE_DAGBANI");
    expect(normalizeDiasporaRoot("Afro-American")).toBe("AFRICAN_AMERICAN");
    expect(normalizeDiasporaRoot("Caribbean")).toBe("CARIBBEAN_OTHER");
  });

  it("rejects values outside the catalog", () => {
    expect(normalizeHeritageIdentity("Martian")).toBeNull();
    expect(normalizeGhanaianHeritage("NotAGroup")).toBeNull();
    expect(normalizeDiasporaRoot("")).toBeNull();
  });
});

describe("heritage catalog", () => {
  it("includes every major Ghanaian grouping, not just four", () => {
    const values = HERITAGE_CATALOG.ghanaianHeritage.flatMap((group) =>
      group.options.map((option) => option.value),
    );

    expect(values).toEqual(
      expect.arrayContaining([
        "ASANTE",
        "FANTE",
        "AKUAPEM",
        "GA_ADANGME",
        "EWE",
        "NKONYA_TEPO",
        "MOLE_DAGBANI",
        "GUAN",
        "GURMA",
        "GRUSI",
        "MANDE",
      ]),
    );
  });

  it("exposes the four tier-1 identities in order, with Open to All", () => {
    expect(HERITAGE_CATALOG.primaryHeritage.map((option) => option.value)).toEqual([
      "GHANAIAN",
      "AFRICAN_DIASPORA",
      "CONTINENTAL_AFRICAN",
      "OPEN_TO_ALL",
    ]);
  });

  it("includes the core diaspora roots", () => {
    const values = HERITAGE_CATALOG.diasporaRoots.map((option) => option.value);

    expect(values).toEqual(
      expect.arrayContaining([
        "AFRICAN_AMERICAN",
        "JAMAICAN",
        "TRINIDADIAN",
        "HAITIAN",
        "AFRO_BRAZILIAN",
        "BLACK_BRITISH",
      ]),
    );
  });
});
