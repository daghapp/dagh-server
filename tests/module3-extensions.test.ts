import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * Unit tests for the Module 3 extensions that carry a rule worth pinning:
 *   - a listing cannot advertise an advance above the statutory cap;
 *   - an event's public payload never exposes registrant identities, and
 *     capacity is enforced;
 *   - a poll vote is validated against the poll it claims to answer.
 */

const prismaMock = {
  propertyListing: { create: vi.fn() },
  event: { findFirst: vi.fn(), findUnique: vi.fn() },
  eventRegistration: {
    count: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
  },
  webinar: { findUnique: vi.fn() },
  webinarPoll: { findFirst: vi.fn() },
  webinarPollVote: { upsert: vi.fn() },
  $transaction: vi.fn(),
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));

const listings = await import("../src/modules/listings/listings.service.js");
const events = await import("../src/modules/events/events.service.js");
const webinars = await import("../src/modules/webinars/webinars.service.js");

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
    fn(prismaMock),
  );
  prismaMock.propertyListing.create.mockResolvedValue({ id: "listing-1" });
  prismaMock.eventRegistration.create.mockResolvedValue({ id: "reg-1" });
});

describe("property listing Rent Act fields", () => {
  const base = { title: "T", description: "D", priceGhs: 100, region: "Greater Accra" };

  it("rejects an advance above the statutory cap", async () => {
    await expect(
      listings.createListing("user-1", {
        ...base,
        rentAdvanceMonths: 12,
        statutoryAdvanceCapMonths: 6,
      }),
    ).rejects.toThrow(/statutory advance cap/);
    expect(prismaMock.propertyListing.create).not.toHaveBeenCalled();
  });

  it("stores the disclosures when within the cap", async () => {
    await listings.createListing("user-1", {
      ...base,
      rentAdvanceMonths: 6,
      statutoryAdvanceCapMonths: 6,
      utilityMetersSeparated: true,
      ghanaPostGps: "GA-123-4567",
    });

    expect(prismaMock.propertyListing.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          rentAdvanceMonths: 6,
          utilityMetersSeparated: true,
          ghanaPostGps: "GA-123-4567",
        }),
      }),
    );
  });
});

describe("events", () => {
  it("returns only an aggregate counter, never registrant identities", async () => {
    prismaMock.event.findFirst.mockResolvedValue({
      id: "ev-1",
      slug: "dialogue",
      title: "Dialogue",
      description: "desc",
      startsAt: new Date(),
      endsAt: null,
      location: null,
      imageUrl: null,
      isPaid: false,
      price: null,
      currency: "GHS",
      capacity: 100,
    });
    prismaMock.eventRegistration.count.mockResolvedValue(42);
    prismaMock.eventRegistration.findUnique.mockResolvedValue(null);

    const result = await events.getPublicEvent("dialogue", "user-1");

    expect(result?.registeredCount).toBe(42);
    expect(result).not.toHaveProperty("registrations");
    expect(result).not.toHaveProperty("attendees");
    expect(JSON.stringify(result)).not.toContain("user-1");
  });

  it("refuses a registration once capacity is reached", async () => {
    prismaMock.event.findFirst.mockResolvedValue({
      id: "ev-1",
      isPublished: true,
      isPaid: false,
      capacity: 2,
    });
    prismaMock.eventRegistration.findUnique.mockResolvedValue(null);
    prismaMock.eventRegistration.count.mockResolvedValue(2);

    await expect(events.registerForEvent("ev-1", "user-1")).rejects.toThrow("Event is full");
    expect(prismaMock.eventRegistration.create).not.toHaveBeenCalled();
  });

  it("is idempotent for an existing registration", async () => {
    prismaMock.event.findFirst.mockResolvedValue({
      id: "ev-1",
      isPublished: true,
      isPaid: false,
      capacity: 2,
    });
    prismaMock.eventRegistration.findUnique.mockResolvedValue({ id: "reg-1" });
    prismaMock.eventRegistration.count.mockResolvedValue(1);

    await expect(events.registerForEvent("ev-1", "user-1")).resolves.toEqual({
      registered: true,
      alreadyRegistered: true,
      registeredCount: 1,
    });
    expect(prismaMock.eventRegistration.create).not.toHaveBeenCalled();
  });
});

describe("webinar poll votes", () => {
  it("rejects a vote on a closed poll", async () => {
    prismaMock.webinarPoll.findFirst.mockResolvedValue({
      id: "p-1",
      isOpen: false,
      options: [{ id: "o-1" }],
    });

    await expect(webinars.votePoll("w-1", "p-1", "user-1", "o-1")).rejects.toThrow(
      "Poll is closed",
    );
    expect(prismaMock.webinarPollVote.upsert).not.toHaveBeenCalled();
  });

  it("rejects an option that does not belong to the poll", async () => {
    prismaMock.webinarPoll.findFirst.mockResolvedValue({
      id: "p-1",
      isOpen: true,
      options: [{ id: "o-1" }],
    });

    await expect(webinars.votePoll("w-1", "p-1", "user-1", "o-2")).rejects.toThrow(
      "Option does not belong to this poll",
    );
    expect(prismaMock.webinarPollVote.upsert).not.toHaveBeenCalled();
  });
});
