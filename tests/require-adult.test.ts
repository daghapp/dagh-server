import { describe, expect, it, vi } from "vitest";
import { requireAdult } from "../src/middleware/require-adult.js";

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

function yearsAgo(years: number): Date {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date;
}

describe("requireAdult", () => {
  it("returns 401 without an authenticated user", () => {
    const res = makeRes();
    const next = vi.fn();

    requireAdult("dating")({} as never, res as never, next);

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 403 DATE_OF_BIRTH_REQUIRED when no date of birth is stored", () => {
    const res = makeRes();
    const next = vi.fn();

    requireAdult("chat")({ user: { id: "u1", dateOfBirth: null } } as never, res as never, next);

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: "DATE_OF_BIRTH_REQUIRED",
        message: "Add your date of birth in your profile settings before using this feature",
        action: "chat",
        minimumAge: 18,
      },
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 403 AGE_RESTRICTED for an under-18 account", () => {
    const res = makeRes();
    const next = vi.fn();

    requireAdult("calls")(
      { user: { id: "u1", dateOfBirth: yearsAgo(17) } } as never,
      res as never,
      next,
    );

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: "AGE_RESTRICTED",
        message: "You must be at least 18 years old to use this feature",
        action: "calls",
        minimumAge: 18,
      },
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("calls next for an adult account", () => {
    const res = makeRes();
    const next = vi.fn();

    requireAdult("dating")(
      { user: { id: "u1", dateOfBirth: yearsAgo(18) } } as never,
      res as never,
      next,
    );

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
  });

  it("uses a validated body dateOfBirth when allowDateOfBirthFromBody is set", () => {
    const res = makeRes();
    const next = vi.fn();

    requireAdult("dating", { allowDateOfBirthFromBody: true })(
      {
        user: { id: "u1", dateOfBirth: null },
        body: { dateOfBirth: new Date("1990-01-15T00:00:00.000Z") },
      } as never,
      res as never,
      next,
    );

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
  });

  it("still rejects when allowDateOfBirthFromBody is set but the body has none and the account has none", () => {
    const res = makeRes();
    const next = vi.fn();

    requireAdult("dating", { allowDateOfBirthFromBody: true })(
      { user: { id: "u1", dateOfBirth: null }, body: {} } as never,
      res as never,
      next,
    );

    expect(res.statusCode).toBe(403);
    expect((res.body as { error: { code: string } }).error.code).toBe("DATE_OF_BIRTH_REQUIRED");
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects an under-18 body dateOfBirth when allowDateOfBirthFromBody is set", () => {
    const res = makeRes();
    const next = vi.fn();

    requireAdult("dating", { allowDateOfBirthFromBody: true })(
      {
        user: { id: "u1", dateOfBirth: null },
        body: { dateOfBirth: yearsAgo(17) },
      } as never,
      res as never,
      next,
    );

    expect(res.statusCode).toBe(403);
    expect((res.body as { error: { code: string } }).error.code).toBe("AGE_RESTRICTED");
    expect(next).not.toHaveBeenCalled();
  });
});
