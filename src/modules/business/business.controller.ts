import { Request, Response } from "express";
import { ok, created, fail } from "../../helpers/response.js";
import { createBusinessUploadPresign, ObjectStorageError } from "../../helpers/object-storage.js";
import { BusinessError } from "./business.errors.js";
import { issueApplyToListHandoff, exchangeHandoffToken } from "./handoff.service.js";
import {
  createBusinessListing,
  updateBusinessListing,
  ingestParcelPolygon,
  payVettingFee,
  submitListingForLegalQueue,
  recordLegalVerification,
  listBusinessListings,
  listPublishedMainApp,
  getPublishedMainAppListing,
  createListingReview,
  listListingReviews,
  getBusinessListing,
} from "./business.service.js";
import {
  createInquiry,
  acceptInquiry,
  postInquiryMessage,
  listInquiryMessages,
} from "./inquiry.service.js";
import { prisma } from "../../config/index.js";
import { getIntelligenceFeed } from "../../services/intelligence-feed.service.js";

function sendError(res: Response, error: unknown) {
  if (error instanceof BusinessError) {
    return fail(res, error.statusCode, {
      code: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
    });
  }
  if (error instanceof ObjectStorageError) {
    return fail(res, error.statusCode, {
      code: error.code,
      message: error.message,
    });
  }
  const status = (error as { statusCode?: number })?.statusCode;
  const code = (error as { code?: string })?.code;
  const message = (error as { message?: string })?.message ?? "Request failed";
  return fail(res, typeof status === "number" ? status : 500, code ? { code, message } : message);
}

function parsePagination(req: Request) {
  const rawLimit = Number(req.query.limit ?? 20);
  const rawOffset = Number(req.query.offset ?? 0);
  return {
    limit: Number.isFinite(rawLimit) ? rawLimit : 20,
    offset: Number.isFinite(rawOffset) ? rawOffset : 0,
  };
}

export class BusinessController {
  // ── Handoff auth ──────────────────────────────────────────────────────────

  async issueHandoff(req: Request, res: Response) {
    try {
      const user = req.user;
      if (!user?.id) return fail(res, 401, "Unauthorized");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await issueApplyToListHandoff(user, {
        intent: body.intent,
        applicationIntent: body.applicationIntent ?? body.application_intent,
        accountRole: body.accountRole ?? body.account_role,
      });
      return ok(res, result);
    } catch (error) {
      return sendError(res, error);
    }
  }

  async exchangeHandoff(req: Request, res: Response) {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const authHeader = req.headers.authorization;
      const bearer =
        typeof authHeader === "string" && authHeader.startsWith("Bearer ")
          ? authHeader.slice("Bearer ".length).trim()
          : undefined;
      const rawToken =
        body.handoffToken ?? body.handoff_token ?? body.token ?? req.query.token ?? bearer;
      if (typeof rawToken !== "string" || !rawToken.trim()) {
        return fail(res, 400, {
          code: "HANDOFF_TOKEN_REQUIRED",
          message: "handoff token is required",
        });
      }
      const result = await exchangeHandoffToken(rawToken.trim(), {
        businessName:
          typeof (body.businessName ?? body.business_name) === "string"
            ? String(body.businessName ?? body.business_name)
            : undefined,
        businessType:
          typeof (body.businessType ?? body.business_type) === "string"
            ? String(body.businessType ?? body.business_type)
            : undefined,
        region: typeof body.region === "string" ? body.region : undefined,
        district: typeof body.district === "string" ? body.district : undefined,
        contactPhone:
          typeof (body.contactPhone ?? body.contact_phone) === "string"
            ? String(body.contactPhone ?? body.contact_phone)
            : undefined,
      });
      return ok(res, result, "Handoff exchanged");
    } catch (error) {
      return sendError(res, error);
    }
  }

  // ── Business profile / listings ───────────────────────────────────────────

  async createListing(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const row = await createBusinessListing(userId, body);
      return created(res, row, "Listing created");
    } catch (error) {
      return sendError(res, error);
    }
  }

  async listMyListings(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const { limit, offset } = parsePagination(req);
      const data = await listBusinessListings(
        userId,
        {
          status: typeof req.query.status === "string" ? req.query.status : undefined,
          published: typeof req.query.published === "string" ? req.query.published : undefined,
        },
        limit,
        offset,
      );
      return ok(res, data);
    } catch (error) {
      return sendError(res, error);
    }
  }

  async getMyListing(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const row = await getBusinessListing(userId, req.params.id as string);
      return ok(res, row);
    } catch (error) {
      return sendError(res, error);
    }
  }

  async updateListing(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const row = await updateBusinessListing(
        userId,
        req.params.id as string,
        (req.body ?? {}) as Record<string, unknown>,
      );
      return ok(res, row, "Listing updated");
    } catch (error) {
      return sendError(res, error);
    }
  }

  async ingestParcel(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const parcelGeoJson =
        body.parcelGeoJson ?? body.parcel_geo_json ?? body.polygon ?? body.geometry;
      if (parcelGeoJson === undefined || parcelGeoJson === null) {
        return fail(res, 400, {
          code: "PARCEL_POLYGON_REQUIRED",
          message: "parcelGeoJson is required",
        });
      }
      const row = await ingestParcelPolygon(userId, req.params.id as string, parcelGeoJson);
      return ok(res, row, "Parcel polygon screened");
    } catch (error) {
      return sendError(res, error);
    }
  }

  async payVettingFee(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const row = await payVettingFee(userId, req.params.id as string, {
        paymentReference:
          typeof (body.paymentReference ?? body.payment_reference) === "string"
            ? String(body.paymentReference ?? body.payment_reference)
            : undefined,
        reference: typeof body.reference === "string" ? body.reference : undefined,
        paymentId:
          typeof (body.paymentId ?? body.payment_id) === "string"
            ? String(body.paymentId ?? body.payment_id)
            : undefined,
      });
      return ok(res, row, "Vetting fee confirmed");
    } catch (error) {
      return sendError(res, error);
    }
  }

  async submitForLegalQueue(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const row = await submitListingForLegalQueue(userId, req.params.id as string);
      return ok(res, row, "Submitted to legal queue");
    } catch (error) {
      return sendError(res, error);
    }
  }

  async presignUpload(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = createBusinessUploadPresign({
        userId,
        documentType: body.documentType ?? body.document_type ?? body.type,
        filename: typeof body.filename === "string" ? body.filename : undefined,
        contentType:
          typeof (body.contentType ?? body.content_type) === "string"
            ? String(body.contentType ?? body.content_type)
            : undefined,
        sizeBytes:
          body.sizeBytes !== undefined || body.size_bytes !== undefined
            ? Number(body.sizeBytes ?? body.size_bytes)
            : undefined,
      });
      return ok(res, result);
    } catch (error) {
      return sendError(res, error);
    }
  }

  // ── GELIS legal portal ────────────────────────────────────────────────────

  async recordVerification(req: Request, res: Response) {
    try {
      const actorId = req.user?.id;
      if (!actorId) return fail(res, 401, "Unauthorized");
      const actor =
        req.user?.accountRole || req.user?.accountType
          ? {
              accountType: req.user?.accountType,
              accountRole: req.user?.accountRole,
            }
          : undefined;
      const row = await recordLegalVerification(
        req.params.id as string,
        actorId,
        (req.body ?? {}) as Record<string, unknown>,
        actor,
      );
      return ok(res, row, "Verification recorded");
    } catch (error) {
      return sendError(res, error);
    }
  }

  // ── SDR-moderated inquiries ───────────────────────────────────────────────

  async createInquiry(req: Request, res: Response) {
    try {
      const clientId = req.user?.id;
      if (!clientId) return fail(res, 401, "Unauthorized");
      const row = await createInquiry(
        clientId,
        req.params.id as string,
        (req.body ?? {}) as Record<string, unknown>,
      );
      return created(res, row, "Inquiry created");
    } catch (error) {
      return sendError(res, error);
    }
  }

  async listBusinessInquiries(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const { limit, offset } = parsePagination(req);
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const where: Record<string, unknown> = {
        ...(status ? { status } : {}),
        OR: [{ ownerId: userId }, { sdrStaffId: userId }],
      };
      const [rows, total] = await Promise.all([
        prisma.businessInquiry.findMany({
          where: where as never,
          orderBy: { createdAt: "desc" },
          take: Math.min(Math.max(limit, 1), 100),
          skip: Math.max(offset, 0),
          select: {
            id: true,
            listingId: true,
            clientId: true,
            ownerId: true,
            sdrStaffId: true,
            status: true,
            serviceFeePaid: true,
            clientAliasCode: true,
            ownerAccessCodeExpiresAt: true,
            ownerAccessCodeConsumedAt: true,
            conversationId: true,
            acceptedAt: true,
            declinedAt: true,
            createdAt: true,
            updatedAt: true,
            listing: {
              select: { id: true, publicAliasCode: true, title: true, region: true },
            },
          },
        }),
        prisma.businessInquiry.count({ where: where as never }),
      ]);
      return ok(res, { rows, total });
    } catch (error) {
      return sendError(res, error);
    }
  }

  async acceptInquiry(req: Request, res: Response) {
    try {
      const ownerId = req.user?.id;
      if (!ownerId) return fail(res, 401, "Unauthorized");
      const row = await acceptInquiry(
        ownerId,
        req.params.id as string,
        (req.body ?? {}) as Record<string, unknown>,
      );
      return ok(res, row, "Inquiry accepted");
    } catch (error) {
      return sendError(res, error);
    }
  }

  async postMessage(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawBody = body.body ?? body.message ?? body.content;
      const row = await postInquiryMessage(req.params.id as string, userId, rawBody);
      return created(res, row, "Message sent");
    } catch (error) {
      return sendError(res, error);
    }
  }

  async listMessages(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const data = await listInquiryMessages(req.params.id as string, userId);
      return ok(res, data);
    } catch (error) {
      return sendError(res, error);
    }
  }

  // ── Main App public listings / reviews / intelligence ─────────────────────

  async listPublished(req: Request, res: Response) {
    try {
      const { limit, offset } = parsePagination(req);
      const data = await listPublishedMainApp(
        {
          region: typeof req.query.region === "string" ? req.query.region : undefined,
          type: typeof req.query.type === "string" ? req.query.type : undefined,
          kind: typeof req.query.kind === "string" ? req.query.kind : undefined,
          q: typeof req.query.q === "string" ? req.query.q : undefined,
        },
        limit,
        offset,
      );
      return ok(res, data);
    } catch (error) {
      return sendError(res, error);
    }
  }

  async getPublished(req: Request, res: Response) {
    try {
      const row = await getPublishedMainAppListing(req.params.id as string);
      if (!row) return fail(res, 404, "Not found");
      return ok(res, row);
    } catch (error) {
      return sendError(res, error);
    }
  }

  async listReviews(req: Request, res: Response) {
    try {
      const { limit, offset } = parsePagination(req);
      const listing = await getPublishedMainAppListing(req.params.id as string);
      if (!listing) return fail(res, 404, "Not found");
      const data = await listListingReviews(req.params.id as string, limit, offset);
      return ok(res, data);
    } catch (error) {
      return sendError(res, error);
    }
  }

  async createReview(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const row = await createListingReview(userId, req.params.id as string, {
        rating: body.rating,
        body: body.body ?? body.review ?? body.content,
      });
      return created(res, row, "Review published");
    } catch (error) {
      return sendError(res, error);
    }
  }

  async intelligenceFeed(_req: Request, res: Response) {
    try {
      const data = await getIntelligenceFeed();
      return ok(res, data);
    } catch (error) {
      return sendError(res, error);
    }
  }
}
