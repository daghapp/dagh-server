import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("API_URL", "https://api.diasporansync.com");
vi.stubEnv("JWT_ACCESS_SECRET", "test-secret");
vi.stubEnv("APP_DEEP_LINK_SCHEME", "diasporansync");

const findUnique = vi.fn();
vi.mock("../src/config/index.js", () => ({ prisma: { dailyBrief: { findUnique } } }));

const { ShareController } = await import("../src/modules/share/share.controller.js");

const BRIEF = {
  id: "b1",
  date: new Date("2026-12-08T00:00:00.000Z"),
  title: "Spotlight Saturday — Daily Brief 2026-12-08",
  summary:
    "Spotlight Saturday: make the most of your Saturday.\n- Visit Labadi Beach\n- Meet 12 new members",
  sourceIds: ["tour:site-1", "members:accra"],
  items: [
    {
      id: "tour:site-1",
      title: "Labadi Beach, Greater Accra — Spotlight Saturday pick",
      body: "Sunset walks by the sea.",
      route: "/itinerary",
      imageUrl: "https://img.example/1.jpg",
    },
    {
      id: "members:accra",
      title: "12 new diaspora members joined near Accra this week",
      body: "Say hello or spark a casual date.",
      route: "/dating/discovery",
    },
  ],
  status: "PUBLISHED",
  publishedAt: new Date("2026-12-08T06:00:00.000Z"),
};

function makeRes() {
  const res = {
    headers: {} as Record<string, string>,
    statusCode: 200,
    body: "",
    jsonBody: null as unknown,
    setHeader(key: string, value: string) {
      res.headers[key.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    send(body: string) {
      res.body = String(body);
      return res;
    },
    json(body: unknown) {
      res.jsonBody = body;
      return res;
    },
  };
  return res;
}

beforeEach(() => {
  vi.clearAllMocks();
  findUnique.mockResolvedValue(BRIEF);
});

describe("daily brief public share page", () => {
  it("renders a readable page with Open Graph tags and no auto-redirect", async () => {
    const controller = new ShareController();
    const res = makeRes();

    await controller.preview(
      {
        params: { type: "brief", id: "2026-12-08" },
        headers: { "user-agent": "Mozilla/5.0 (WhatsApp)" },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.headers["cache-control"]).toContain("public");
    expect(res.body).toContain('property="og:title"');
    expect(res.body).toContain("Spotlight Saturday — Daily Brief 2026-12-08");
    expect(res.body).toContain("Labadi Beach");
    expect(res.body).toContain("12 new diaspora members joined near Accra this week");
    expect(res.body).toContain('property="og:image" content="https://img.example/1.jpg"');
    expect(res.body).toContain("diasporansync://share/brief/2026-12-08");
    // Readable in-browser: it must not bounce straight into the app.
    expect(res.body).not.toContain("window.location.href");
    // Looks the brief up by its date column.
    expect(findUnique.mock.calls[0][0].where.date.toISOString()).toBe("2026-12-08T00:00:00.000Z");
  });

  it("returns 404 for a brief that is not published", async () => {
    findUnique.mockResolvedValue({ ...BRIEF, status: "DRAFT" });
    const controller = new ShareController();
    const res = makeRes();

    await controller.preview(
      { params: { type: "brief", id: "2026-12-08" }, headers: {} } as never,
      res as never,
    );

    expect(res.statusCode).toBe(404);
    expect((res.jsonBody as { success: boolean }).success).toBe(false);
  });

  it("returns 404 for an unknown date", async () => {
    findUnique.mockResolvedValue(null);
    const controller = new ShareController();
    const res = makeRes();

    await controller.preview(
      { params: { type: "brief", id: "2026-01-01" }, headers: {} } as never,
      res as never,
    );

    expect(res.statusCode).toBe(404);
  });
});

describe("daily brief share links", () => {
  it("creates a clean public share URL and deep link for a brief", async () => {
    const controller = new ShareController();
    const res = makeRes();

    await controller.createLink(
      { body: { type: "brief", id: "2026-12-08" }, user: { id: "u1" } } as never,
      res as never,
    );

    const payload = (res.jsonBody as { success: boolean; data: Record<string, unknown> }).data;
    expect(res.jsonBody).toMatchObject({ success: true });
    expect(payload.shareUrl).toBe("https://api.diasporansync.com/share/brief/2026-12-08");
    expect(payload.deepLink).toBe("diasporansync://share/brief/2026-12-08");
    expect(payload.imageUrl).toBe("https://img.example/1.jpg");
  });
});
