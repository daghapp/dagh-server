import { describe, expect, it } from "vitest";
import { verifiedHubtelStatus } from "../src/helpers/hubtel-status.js";

describe("Hubtel collection verification", () => {
  const payment = { reference: "ORDER-1", amount: 50, currency: "GHS" };
  const data = { clientReference: "ORDER-1", amount: 50, status: "Paid" };
  const payload = { responseCode: "0000", data };

  it("accepts only the matching paid collection", () => {
    expect(verifiedHubtelStatus(payload, payment)).toBe("SUCCESS");
    const wrongAmount = { ...payload, data: { ...data, amount: 49 } };
    expect(verifiedHubtelStatus(wrongAmount, payment)).toBeNull();
    const wrongReference = { ...payload, data: { ...data, clientReference: "OTHER" } };
    expect(verifiedHubtelStatus(wrongReference, payment)).toBeNull();
  });

  it("does not interpret successful API responses as successful payments", () => {
    const unpaid = { ...payload, data: { ...data, status: "Unpaid" } };
    expect(verifiedHubtelStatus(unpaid, payment)).toBe("PENDING");
    const invalid = { ...payload, data: { ...data, status: "Refunded" } };
    expect(verifiedHubtelStatus(invalid, payment)).toBeNull();
    expect(verifiedHubtelStatus({ responseCode: "0000" }, payment)).toBeNull();
  });

  it("rejects invalid amounts and unsupported currencies", () => {
    const invalid = { ...payload, data: { ...data, amount: NaN } };
    expect(verifiedHubtelStatus(invalid, payment)).toBeNull();
    expect(verifiedHubtelStatus(payload, { ...payment, currency: "USD" })).toBeNull();
  });
});
