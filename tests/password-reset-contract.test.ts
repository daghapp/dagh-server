import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { resetPasswordSchema } from "../src/validator/password-auth-validator.js";

/**
 * Password reset contract for the admin console.
 *
 * The admin console posts `{ email, otp, password }` to `/auth/reset-password`
 * while member clients send `newPassword`. The validator originally required
 * only `newPassword`, so the admin console's final reset step failed validation
 * even though its OTP request succeeded. These tests lock in both spellings.
 */

const prismaMock = {
  user: { findUnique: vi.fn(), update: vi.fn() },
  otp: { findFirst: vi.fn(), update: vi.fn(), deleteMany: vi.fn() },
  deviceToken: { findMany: vi.fn(), deleteMany: vi.fn() },
  adminActivityLog: { deleteMany: vi.fn() },
  $transaction: vi.fn(),
};

const helpersMock = {
  sendOtp: vi.fn(),
  verifyOtp: vi.fn(),
  generateAccessToken: vi.fn(),
  generateRefreshToken: vi.fn(),
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/config/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../src/helpers/index.js", () => helpersMock);
vi.mock("../src/modules/devices/devices.controller.js", () => ({
  disableAllUserDevices: vi.fn(),
}));
const bcryptMock = { hash: vi.fn(async () => "hashed-new-password"), compare: vi.fn() };
vi.mock("bcrypt", () => ({ ...bcryptMock, default: bcryptMock }));
vi.mock("jsonwebtoken", () => ({ default: { verify: vi.fn(), sign: vi.fn() } }));
vi.mock("../src/services/community.service.js", () => ({
  resolveChannelAccessForLogin: vi.fn(),
  resolveChannelAccessForRead: vi.fn(),
}));

const { PasswordAuthController } =
  await import("../src/modules/authentication/password-auth.controller.js");
const controller = new PasswordAuthController();

const ADMIN = {
  id: "admin-1",
  email: "admin@dagh.app",
  accountType: "ADMIN",
  passwordHash: "old-hash",
};

function mockRes() {
  const res = {
    statusCode: 200,
    body: null as Record<string, unknown> | null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      this.body = body;
      return this;
    },
  };
  return res;
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue(ADMIN);
  prismaMock.otp.findFirst.mockResolvedValue({
    id: "otp-1",
    code: "hashed-otp",
    attempts: 0,
    expiresAt: new Date(Date.now() + 60_000),
  });
  prismaMock.otp.update.mockResolvedValue({});
  prismaMock.otp.deleteMany.mockResolvedValue({ count: 1 });
  prismaMock.user.update.mockResolvedValue({ ...ADMIN, passwordHash: "hashed-new-password" });
  prismaMock.deviceToken.deleteMany.mockResolvedValue({ count: 0 });
  helpersMock.verifyOtp.mockResolvedValue(true);
});

describe("resetPasswordSchema", () => {
  it("accepts the admin console's `password` field", () => {
    const parsed = resetPasswordSchema.parse({
      email: "admin@dagh.app",
      otp: "123456",
      password: "NewPassword123!",
    });

    expect(parsed.newPassword).toBe("NewPassword123!");
  });

  it("keeps accepting the member client's `newPassword` field", () => {
    const parsed = resetPasswordSchema.parse({
      email: "ama@example.com",
      otp: "123456",
      newPassword: "NewPassword123!",
    });

    expect(parsed.newPassword).toBe("NewPassword123!");
  });

  it("rejects a reset without any new password field", () => {
    expect(resetPasswordSchema.safeParse({ email: "admin@dagh.app", otp: "123456" }).success).toBe(
      false,
    );
  });

  it("rejects a weak password from either field name", () => {
    expect(
      resetPasswordSchema.safeParse({
        email: "admin@dagh.app",
        otp: "123456",
        password: "password",
      }).success,
    ).toBe(false);
    expect(
      resetPasswordSchema.safeParse({
        email: "admin@dagh.app",
        otp: "123456",
        newPassword: "password",
      }).success,
    ).toBe(false);
  });

  it("rejects conflicting password aliases", () => {
    expect(
      resetPasswordSchema.safeParse({
        email: "admin@dagh.app",
        otp: "123456",
        password: "NewPassword123!",
        newPassword: "DifferentPass123!",
      }).success,
    ).toBe(false);
  });
});

describe("POST /auth/reset-password with the admin console payload", () => {
  it("updates the admin password and revokes existing sessions", async () => {
    const body = resetPasswordSchema.parse({
      email: "admin@dagh.app",
      otp: "123456",
      password: "NewPassword123!",
    });
    const res = mockRes();

    await controller.resetPassword({ body } as unknown as Request, res as unknown as Response);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      message: "Password reset successfully",
    });
    expect(helpersMock.verifyOtp).toHaveBeenCalledWith("hashed-otp", "123456");
    expect(bcryptMock.hash).toHaveBeenCalledWith("NewPassword123!", 10);
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { email: "admin@dagh.app" },
      data: expect.objectContaining({
        passwordHash: "hashed-new-password",
        passwordLastChanged: expect.any(Date),
      }),
    });
    expect(prismaMock.deviceToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: "admin-1" },
    });
    expect(prismaMock.otp.deleteMany).toHaveBeenCalledWith({ where: { id: "otp-1" } });
  });
});
