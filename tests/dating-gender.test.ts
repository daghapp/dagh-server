import { describe, expect, it } from "vitest";
import { canDatingInteract, datingGenderBlockMessage } from "../src/helpers/dating-gender.js";

describe("canDatingInteract", () => {
  it("only allows opposite genders", () => {
    expect(canDatingInteract("MALE", "FEMALE")).toBe(true);
    expect(canDatingInteract("FEMALE", "MALE")).toBe(true);
    expect(canDatingInteract("MALE", "MALE")).toBe(false);
    expect(canDatingInteract("FEMALE", "FEMALE")).toBe(false);
    expect(canDatingInteract("MALE", "NON_BINARY")).toBe(false);
    expect(canDatingInteract(null, "FEMALE")).toBe(false);
  });
});

describe("datingGenderBlockMessage", () => {
  it("names the shared gender when both members are the same", () => {
    expect(datingGenderBlockMessage("MALE", "MALE")).toContain("also male");
    expect(datingGenderBlockMessage("FEMALE", "FEMALE")).toContain("also female");
    expect(datingGenderBlockMessage("NON_BINARY", "NON_BINARY")).toContain("share the same gender");
  });

  it("explains when the target's gender is unavailable or unmatchable", () => {
    expect(datingGenderBlockMessage("MALE", null)).toContain("gender isn't available");
    expect(datingGenderBlockMessage("MALE", "PREFER_NOT_TO_SAY")).toContain(
      "isn't one that can be matched",
    );
  });

  it("asks the viewer to set their gender when it is missing", () => {
    expect(datingGenderBlockMessage(null, "FEMALE")).toContain("Set your gender");
  });

  it("always explains the opposite-gender rule for matchable genders", () => {
    expect(datingGenderBlockMessage("MALE", "MALE")).toContain("different gender");
    expect(datingGenderBlockMessage("FEMALE", "FEMALE")).toContain("different gender");
  });
});
