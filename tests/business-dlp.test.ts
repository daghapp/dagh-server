import { describe, it, expect } from "vitest";
import {
  DLP_FLAGS,
  redactDlp,
  screenListingText,
  containsContactLeak,
} from "../src/helpers/dlp-redaction.js";

describe("DLP / NLP text screening", () => {
  it("redacts phone numbers, emails, social handles and payment links", () => {
    const result = redactDlp(
      "Call +233 20 123 4567 or email owner@example.com. WhatsApp me on @kwame_owner. Pay via https://paypal.me/owner or https://wa.me/233201234567",
    );

    expect(result.text).not.toContain("+233");
    expect(result.text).not.toContain("owner@example.com");
    expect(result.text).not.toContain("@kwame_owner");
    expect(result.text).not.toContain("paypal.me");
    expect(result.text).not.toContain("wa.me");
    expect(result.flags).toEqual(
      expect.arrayContaining([
        DLP_FLAGS.PHONE_NUMBER,
        DLP_FLAGS.EMAIL,
        DLP_FLAGS.SOCIAL_HANDLE,
        DLP_FLAGS.PAYMENT_LINK,
      ]),
    );
    expect(result.changed).toBe(true);
    expect(result.redacted).toBe(result.text);
  });

  it("redacts scam phrasing and off-platform payment requests", () => {
    const result = redactDlp(
      "Send deposit directly outside the app and don't tell the platform. Guaranteed profit, urgent payment.",
    );

    expect(result.text).not.toMatch(/outside the app/i);
    expect(result.text).not.toMatch(/guaranteed profit/i);
    expect(result.flags).toContain(DLP_FLAGS.SCAM_PHRASE);
    expect(result.flags).toContain(DLP_FLAGS.PAYMENT_LINK);
  });

  it("leaves ordinary property copy intact", () => {
    const result = redactDlp(
      "Three bedroom house in East Legon with a fenced garden and verified title.",
    );

    expect(result.flags).toEqual([]);
    expect(result.text).toBe(
      "Three bedroom house in East Legon with a fenced garden and verified title.",
    );
    expect(result.changed).toBe(false);
  });

  it("screens listing titles and descriptions before indexing", () => {
    const screened = screenListingText(
      "Land for sale - call 0244123456",
      "Contact seller at land.seller@gmail.com",
    );

    expect(screened.title).not.toContain("0244123456");
    expect(screened.description).not.toContain("land.seller@gmail.com");
    expect(screened.flags).toEqual(
      expect.arrayContaining([DLP_FLAGS.PHONE_NUMBER, DLP_FLAGS.EMAIL]),
    );
  });

  it("detects contact leaks for pre-publish checks", () => {
    expect(containsContactLeak("email me at test@example.com")).toBe(true);
    expect(containsContactLeak("Spacious family home in Kumasi")).toBe(false);
  });
});
