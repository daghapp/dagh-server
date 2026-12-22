import jwt, { JwtPayload } from "jsonwebtoken";
import { Request, Response, NextFunction } from "express";
import { prisma } from "../config/index.js";

const JWT_SECRET = process.env.JWT_ACCESS_SECRET;

/**
 * Populates `req.user` when a valid Bearer token is present, but never rejects.
 *
 * For read endpoints that are public yet richer when signed in (the Daily Brief
 * is re-ranked per member). Missing, malformed, or expired tokens simply leave
 * the request anonymous instead of turning a public read into a 401.
 */
export default async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!JWT_SECRET || !authHeader?.startsWith("Bearer ")) return next();

  try {
    const decoded = jwt.verify(authHeader.slice("Bearer ".length), JWT_SECRET) as JwtPayload & {
      id: string;
      kind?: string;
    };
    // MFA and password-reset tokens are not sessions.
    if (decoded.kind) return next();

    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: {
        id: true,
        email: true,
        accountType: true,
        fullName: true,
        dateOfBirth: true,
      },
    });
    if (user) req.user = user;
  } catch {
    // Anonymous access is allowed; an invalid token stays anonymous.
  }
  next();
}
