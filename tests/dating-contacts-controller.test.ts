import { beforeEach, describe, expect, it, vi } from "vitest";

const summary = {
  matches: [],
  matchedCount: 0,
  contactsOnAppCount: 7,
  totalContacts: 20,
  unmatchedCount: 20,
  banner: "7 of your contacts are on Diaspora Sync.",
};

const serviceMock = {
  getContactSyncStatus: vi.fn(),
  getDatingContactSummary: vi.fn(async () => summary),
  revokeDatingContactConsent: vi.fn(),
  syncDatingContacts: vi.fn(),
};

const contactsMock = vi.hoisted(() => ({
  buildInviteLink: vi.fn(async () => ({ token: "invite-token" })),
}));

vi.mock("../src/services/dating-contacts.service.js", () => serviceMock);
vi.mock("../src/modules/contacts/contacts.service.js", () => contactsMock);

const { getContactsForDating } =
  await import("../src/modules/dating/dating-contacts.controller.js");

function makeRes() {
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

function makeReq(query: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return { user: { id: "caller" }, query, headers } as never;
}

describe("GET /dating/contacts/matches scope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("applies the opposite-gender dating filter by default", async () => {
    await getContactsForDating(makeReq(), makeRes() as never);

    expect(serviceMock.getDatingContactSummary).toHaveBeenCalledWith("caller", {
      allGenders: false,
    });
  });

  it("returns the full contact book when scope=people", async () => {
    await getContactsForDating(makeReq({ scope: "people" }), makeRes() as never);

    expect(serviceMock.getDatingContactSummary).toHaveBeenCalledWith("caller", {
      allGenders: true,
    });
  });

  it("applies the opposite-gender dating filter when scope=dating", async () => {
    await getContactsForDating(makeReq({ scope: "dating" }), makeRes() as never);

    expect(serviceMock.getDatingContactSummary).toHaveBeenCalledWith("caller", {
      allGenders: false,
    });
  });

  it("honours allGenders=false and allGenders=true", async () => {
    await getContactsForDating(makeReq({ allGenders: "false" }), makeRes() as never);
    await getContactsForDating(makeReq({ allGenders: "true" }), makeRes() as never);

    expect(serviceMock.getDatingContactSummary).toHaveBeenNthCalledWith(1, "caller", {
      allGenders: false,
    });
    expect(serviceMock.getDatingContactSummary).toHaveBeenNthCalledWith(2, "caller", {
      allGenders: true,
    });
  });

  it("passes the caller platform through to the invite link", async () => {
    await getContactsForDating(makeReq({}, { "x-client-platform": "ios" }), makeRes() as never);

    expect(contactsMock.buildInviteLink).toHaveBeenCalledWith("caller", "ios");
  });
});
