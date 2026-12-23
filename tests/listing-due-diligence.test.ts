import { describe, it, expect } from "vitest";
import {
  assertTransition,
  SEARCH_REQUEST_STATUSES,
} from "../src/modules/listings/listings.service.js";

describe("listing search-request state machine", () => {
  it("walks the happy path from submission to completion", () => {
    const path = [
      "SUBMITTED",
      "UNDER_REVIEW",
      "LAWYER_ASSIGNED",
      "GELIS_REQUESTED",
      "GELIS_CLEAR",
      "COMPLETED",
    ];
    for (let i = 0; i < path.length - 1; i += 1) {
      expect(() => assertTransition(path[i], path[i + 1])).not.toThrow();
    }
  });

  it("treats legacy PENDING rows as SUBMITTED", () => {
    expect(() => assertTransition("PENDING", "UNDER_REVIEW")).not.toThrow();
  });

  it("refuses to skip the GELIS request", () => {
    expect(() => assertTransition("LAWYER_ASSIGNED", "GELIS_CLEAR")).toThrow();
  });

  it("allows an encumbrance result to be closed out", () => {
    expect(() => assertTransition("GELIS_REQUESTED", "ENCUMBRANCE_FOUND")).not.toThrow();
    expect(() => assertTransition("ENCUMBRANCE_FOUND", "COMPLETED")).not.toThrow();
  });

  it("keeps the terminal status list explicit", () => {
    expect(SEARCH_REQUEST_STATUSES).toContain("COMPLETED");
    expect(SEARCH_REQUEST_STATUSES).toContain("REJECTED");
  });
});
