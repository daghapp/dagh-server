import express from "express";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: { dateOfBirth: null as Date | null },
  stub: () => (_req: unknown, res: { json: (body: unknown) => void }) => {
    res.json({ success: true });
  },
}));

const { session } = mocks;

vi.mock("../src/middleware/protected.js", () => ({
  default: (req: { user?: unknown }, _res: unknown, next: () => void) => {
    req.user = { id: "user-1", dateOfBirth: mocks.session.dateOfBirth };
    next();
  },
}));

vi.mock("../src/modules/dating/dating.controller.js", () => ({
  getMyDatingProfile: mocks.stub(),
  initDatingProfile: mocks.stub(),
  updateDatingProfile: mocks.stub(),
  deactivateDatingProfile: mocks.stub(),
  getDatingProfileById: mocks.stub(),
  getDatingProfileByUsername: mocks.stub(),
  getDatingProfileSuggestions: mocks.stub(),
  getDatingProfileShare: mocks.stub(),
  getDatingProfileStatus: mocks.stub(),
  getDiscoveryPreference: mocks.stub(),
  updateDiscoveryPreference: mocks.stub(),
  updateDatingLocation: mocks.stub(),
  getHeritageOptions: mocks.stub(),
}));

vi.mock("../src/modules/dating/dating-contacts.controller.js", () => ({
  deleteContactsForDating: mocks.stub(),
  getContactsForDating: mocks.stub(),
  getContactsForDatingStatus: mocks.stub(),
  syncContactsForDating: mocks.stub(),
}));

vi.mock("../src/modules/dating/swipe.controller.js", () => ({
  recordSwipe: mocks.stub(),
  getRecommendations: mocks.stub(),
  getMyMatches: mocks.stub(),
  getLikesReceived: mocks.stub(),
  unmatchUser: mocks.stub(),
  getLikesSent: mocks.stub(),
  getRelationshipStatus: mocks.stub(),
}));

const { router: datingRouter } = await import("../src/routes/dating.routes.js");

const app = express();
app.use(express.json());
app.use("/dating", datingRouter);

const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, () => resolve(s));
});
const address = server.address();
if (!address || typeof address === "string") throw new Error("Test server did not bind");
const baseUrl = `http://127.0.0.1:${address.port}`;

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe("dating profile setup is reachable before a date of birth is stored", () => {
  beforeEach(() => {
    session.dateOfBirth = null;
  });

  it("lets POST /dating/profile/init save a profile together with dateOfBirth", async () => {
    const response = await fetch(`${baseUrl}/dating/profile/init`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dateOfBirth: "1990-01-15", headline: "Hello" }),
    });

    expect(response.status).toBe(200);
  });

  it("lets PATCH /dating/profile save dateOfBirth", async () => {
    const response = await fetch(`${baseUrl}/dating/profile`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dateOfBirth: "1990-01-15" }),
    });

    expect(response.status).toBe(200);
  });

  it("still rejects a setup request that supplies no date of birth", async () => {
    const response = await fetch(`${baseUrl}/dating/profile/init`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ headline: "Hello" }),
    });

    expect(response.status).toBe(403);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("DATE_OF_BIRTH_REQUIRED");
  });

  it("keeps the age gate on the rest of the dating routes", async () => {
    const response = await fetch(`${baseUrl}/dating/recommendations`);
    expect(response.status).toBe(403);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("DATE_OF_BIRTH_REQUIRED");
  });

  it("lets the rest of the dating routes through once a date of birth is stored", async () => {
    session.dateOfBirth = new Date("1990-01-15T00:00:00.000Z");
    const response = await fetch(`${baseUrl}/dating/recommendations`);
    expect(response.status).toBe(200);
  });
});
