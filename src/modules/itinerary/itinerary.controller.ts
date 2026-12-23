import { Request, Response } from "express";
import {
  createTourRequest,
  getAllTourSites,
  getItineraryByRequestId,
  getTourRequestsByUserId,
  getTourSiteById,
  selectDatingProfilesForTour,
  getDatingSelectionsForTour,
  selectDayTransport,
  TOUR_SITE_PAGE_SIZE_MAX,
} from "./itinerary.service.js";
import { createTourRequestSchema } from "../../validator/itinerary-validator.js";
import {
  requireKYCVerification,
  KYCVerificationError,
} from "../../services/kyc-verification.service.js";

import { prisma } from "../../config/index.js";
import { ok, fail, paginated } from "../../helpers/response.js";
import {
  loadActiveTransportServices,
  resolveMobilityForSites,
} from "../../services/mobility.service.js";
import {
  loadOwnedTourRequest,
  requestItineraryAccess,
  startGeneration,
} from "./itinerary-access.service.js";
import { buildItineraryCalendar } from "../../helpers/itinerary-export.js";

// ─────────────────────────────────────────
// GET /api/tours/sites
//
// Optional query params keep the old "return everything" contract when absent:
//   region, category, q  filter the catalogue
//   fields=card          drop history/detail-only fields for list screens
//   limit, offset        page instead of downloading the whole catalogue
// ─────────────────────────────────────────
function intQuery(value: unknown): number | undefined {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined;
}

function stringQuery(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

export async function getTourSites(req: Request, res: Response) {
  try {
    const limit = intQuery(req.query.limit);
    const offset = intQuery(req.query.offset);
    const { rows, total } = await getAllTourSites({
      region: stringQuery(req.query.region),
      category: stringQuery(req.query.category),
      q: stringQuery(req.query.q),
      fields: req.query.fields === "card" ? "card" : "full",
      limit,
      offset,
    });

    // The catalogue only changes when an admin adds a site, so a short public
    // cache is safe and makes repeat opens instant.
    res.setHeader("Cache-Control", "public, max-age=300, stale-while-revalidate=600");

    if (limit !== undefined) {
      const pageSize = Math.min(Math.max(limit, 1), TOUR_SITE_PAGE_SIZE_MAX);
      const page = Math.floor(Math.max(offset ?? 0, 0) / pageSize) + 1;
      return paginated(
        res,
        rows,
        total ?? rows.length,
        page,
        pageSize,
        "Tour sites retrieved successfully.",
      );
    }
    return ok(res, rows, "Tour sites retrieved successfully.");
  } catch (error) {
    console.error("[getTourSites]", error);
    return fail(res, 500, "Failed to retrieve tour sites.");
  }
}

// ─────────────────────────────────────────
// GET /api/tours/sites/:siteId
// Full detail for one site (history, album) loaded only when a card is opened.
// ─────────────────────────────────────────
export async function getTourSiteDetail(req: Request, res: Response) {
  try {
    const site = await getTourSiteById(req.params.siteId as string);
    if (!site) return fail(res, 404, "Tour site not found.");

    res.setHeader("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400");
    return ok(res, site, "Tour site retrieved successfully.");
  } catch (error) {
    console.error("[getTourSiteDetail]", error);
    return fail(res, 500, "Failed to retrieve tour site.");
  }
}

// ─────────────────────────────────────────
// GET /api/tours/sites/:siteId/mobility
// Standalone §2 mobility lookup — same engine the itinerary response uses.
// ─────────────────────────────────────────
export async function getSiteMobility(req: Request, res: Response) {
  try {
    const siteId = req.params.siteId as string;
    const transportType =
      typeof req.query.transportType === "string" ? req.query.transportType : null;

    const site = await prisma.tourSite.findUnique({
      where: { id: siteId },
      select: {
        id: true,
        latitude: true,
        longitude: true,
        region: true,
        transit_profile: true,
      },
    });

    if (!site) return fail(res, 404, "Tour site not found.");

    const services = await loadActiveTransportServices();
    const mobility = await resolveMobilityForSites(
      [
        {
          id: site.id,
          latitude: site.latitude,
          longitude: site.longitude,
          region: site.region,
          transitProfile: site.transit_profile,
        },
      ],
      { wantedTransportType: transportType, services },
    );

    return ok(res, mobility[site.id], "Mobility options retrieved successfully.");
  } catch (error) {
    console.error("[getSiteMobility]", error);
    return fail(res, 500, "Failed to retrieve mobility options.");
  }
}

// ─────────────────────────────────────────
// POST /api/tours/request
// ─────────────────────────────────────────
export async function postTourRequest(req: Request, res: Response) {
  try {
    const parsed = createTourRequestSchema.safeParse(req.body);

    if (!parsed.success) {
      const errors = parsed.error.issues.map((e) => ({
        field: e.path.join("."),
        message: e.message,
      }));
      return res.status(400).json({
        success: false,
        error: "Validation failed. Please check your request.",
        details: errors,
      });
    }

    // Step 2 — Verification gate: casual-dating unlocks only for KYC-verified users.
    // If the user opted into casual dating but is not fully verified, block with 403
    // and prompt them to complete verification before the dating module can proceed.
    if (parsed.data.casualDatingInterest) {
      try {
        await requireKYCVerification(req.user?.id as string);
      } catch (error) {
        if (error instanceof KYCVerificationError) {
          return fail(
            res,
            error.statusCode,
            {
              code: error.code,
              message: error.message,
              nextStep: error.currentStep,
              completedSteps: error.details?.completedSteps,
              requiredSteps: error.details?.requiredSteps,
            },
            {
              action: "COMPLETE_VERIFICATION",
              redirect: "/verification",
            },
          );
        }
        console.error("[postTourRequest][KYC]", error);
        return fail(res, 500, "Failed to verify identity for casual dating.");
      }
    }

    const result = await createTourRequest({ ...parsed.data, userId: req.user?.id as string });

    // Feasibility failure — valid request but unworkable plan
    if (!result.success) {
      return res.status(422).json(result);
    }

    // If feasible, frontend needs price before initiating payment
    if (result.success && result.data?.itinerary === null) {
      const durationDays = parsed.data.durationDays;
      const price = durationDays <= 4 ? 350 : 500;

      return res.status(201).json({
        ...result,
        price,
      });
    }

    return res.status(201).json(result);
  } catch (error) {
    console.error("[postTourRequest]", error);
    return fail(res, 500, "An unexpected error occurred while generating your itinerary.");
  }
}

// ─────────────────────────────────────────
// GET /api/tours/itinerary/:tourRequestId
// ─────────────────────────────────────────
export async function getItinerary(req: Request, res: Response) {
  try {
    const tourRequestId = req.params["tourRequestId"] as string;

    if (!tourRequestId) {
      return fail(res, 400, "Tour request ID is required.");
    }

    const userId = req.user?.id as string;

    // Owner-scoped load. Another account's request is reported as missing so
    // request IDs cannot be probed, and a recorded access decision is required
    // before generated content is returned.
    const access = await loadOwnedTourRequest(tourRequestId, userId);
    if (!access) {
      return fail(res, 404, "TOUR_REQUEST_NOT_FOUND");
    }

    if (!access.itinerary && access.accessGrant) {
      const grant = access.accessGrant;

      if (grant.status !== "COMPLETED") {
        if (grant.status === "FAILED") {
          if (
            grant.lastError === "ITINERARY_NOT_FEASIBLE" ||
            grant.lastError === "NO_SITES_FOR_ITINERARY"
          ) {
            return fail(res, 400, grant.lastError);
          }
          // Transient failure: a retry may resume the same job. The client
          // keeps polling while it runs.
          startGeneration(grant.id);
          return fail(res, 503, "ITINERARY_GENERATION_UNAVAILABLE");
        }

        // Generation is still pending/running. Nudge the idempotent worker and
        // answer with the normal pre-generation signal instead of a 200 that
        // carries no itinerary.
        startGeneration(grant.id);
        return fail(res, 403, "PAYMENT_REQUIRED");
      }
    }

    const accessGranted = Boolean(access.accessGrant) || access.paymentStatus === "SUCCESS";
    const itinerary = await getItineraryByRequestId(tourRequestId, userId, { accessGranted });

    if (!itinerary) {
      return fail(res, 404, "No itinerary found for this tour request.");
    }

    const tourRequest = await prisma.tourRequest.findUnique({
      where: { id: tourRequestId },
      select: {
        id: true,
        userId: true,
        tourType: true,
        durationDays: true,
        paymentStatus: true,
        paymentId: true,
        status: true,
        // primaryPlaceOfStay: true,
        // proofOfAccommodationUrl: true,

        relocationInterest: true,

        createdAt: true,

        // updatedAt: true,
        selectedSites: {
          include: {
            tourSite: true,
          },
        },
      },
    });

    const durationDays = itinerary.totalDays - 2;
    const price = durationDays <= 4 ? 350 : 500;

    return ok(
      res,
      {
        itinerary,
        request: tourRequest,
        price: itinerary.isFeasible ? price : null,
      },
      "Itinerary retrieved successfully.",
    );
  } catch (error) {
    console.error("[getItinerary]", error);

    const code = error instanceof Error ? error.message : "UNKNOWN_ERROR";

    let status = 500;
    if (code === "TOUR_REQUEST_NOT_FOUND") status = 404;
    if (code === "FORBIDDEN") status = 403;
    if (code === "PAYMENT_REQUIRED") status = 403;
    if (code === "ITINERARY_NOT_FEASIBLE") status = 400;
    if (code === "NO_SITES_FOR_ITINERARY") status = 400;

    return fail(res, status, code);
  }
}

// ─────────────────────────────────────────
// GET /itinerary/:tourRequestId/export.ics
// Calendar export of a generated itinerary (same access rules as GET).
// ─────────────────────────────────────────
export async function exportItineraryCalendar(req: Request, res: Response) {
  try {
    const tourRequestId = req.params["tourRequestId"] as string;
    if (!tourRequestId) return fail(res, 400, "Tour request ID is required.");

    const userId = req.user?.id as string;
    const access = await loadOwnedTourRequest(tourRequestId, userId);
    if (!access) return fail(res, 404, "TOUR_REQUEST_NOT_FOUND");

    // A pending generation grant is not exportable yet.
    if (!access.itinerary && access.accessGrant && access.accessGrant.status !== "COMPLETED") {
      if (access.accessGrant.status === "FAILED") {
        const reason = access.accessGrant.lastError;
        const status =
          reason === "ITINERARY_NOT_FEASIBLE" || reason === "NO_SITES_FOR_ITINERARY" ? 400 : 503;
        return fail(res, status, reason ?? "ITINERARY_GENERATION_FAILED");
      }
      return fail(res, 403, "PAYMENT_REQUIRED");
    }

    const accessGranted = Boolean(access.accessGrant) || access.paymentStatus === "SUCCESS";
    const itinerary = await getItineraryByRequestId(tourRequestId, userId, { accessGranted });

    const calendar = buildItineraryCalendar(itinerary);
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="dagh-itinerary-${itinerary.id}.ics"`,
    );
    return res.status(200).send(calendar);
  } catch (error) {
    console.error("[exportItineraryCalendar]", error);
    const code = error instanceof Error ? error.message : "UNKNOWN_ERROR";

    let status = 500;
    if (code === "TOUR_REQUEST_NOT_FOUND") status = 404;
    if (code === "FORBIDDEN") status = 403;
    if (code === "PAYMENT_REQUIRED") status = 403;
    if (code === "ITINERARY_NOT_FEASIBLE") status = 400;
    if (code === "NO_SITES_FOR_ITINERARY") status = 400;

    return fail(res, status, code);
  }
}

// ─────────────────────────────────────────
// POST /itinerary/:tourRequestId/generate
// Authenticated entry point for itinerary generation (used by iOS for every
// request, including temporary free access). Records the access decision once
// and starts the existing generation pipeline; GET /:tourRequestId confirms.
// ─────────────────────────────────────────
export async function generateItinerary(req: Request, res: Response) {
  try {
    const userId = req.user?.id as string;
    if (!userId) return fail(res, 401, "Unauthorized");

    const tourRequestId = req.params["tourRequestId"] as string;
    if (!tourRequestId) return fail(res, 400, "Tour request ID is required.");

    const result = await requestItineraryAccess(tourRequestId, userId);

    if (result.status === "NOT_FOUND") {
      return fail(res, 404, "TOUR_REQUEST_NOT_FOUND");
    }

    if (result.status === "INVALID") {
      return fail(res, 422, { code: "INVALID_TOUR_REQUEST", message: result.message });
    }

    if (result.status === "MEMBERSHIP_REQUIRED") {
      // Top-level code is the contract the iOS app branches on to open the
      // plan screen. Platform headers are never part of this decision.
      return res.status(403).json({
        success: false,
        code: "MEMBERSHIP_REQUIRED",
        message: "An active membership is required.",
      });
    }

    return ok(
      res,
      { granted: true, tourRequestId: result.tourRequestId },
      "Itinerary generation granted.",
    );
  } catch (error) {
    console.error("[generateItinerary]", error);
    return fail(res, 503, {
      code: "GENERATION_UNAVAILABLE",
      message: "Itinerary generation is temporarily unavailable.",
    });
  }
}

export async function getUserTourRequests(req: Request, res: Response) {
  try {
    const userId = req.user?.id as string;

    if (!userId) {
      return fail(res, 401, "Unauthorized");
    }

    const limitRaw = Number(req.query.limit);
    const pageRaw = Number(req.query.page);
    const take =
      Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 100) : 50;
    const page = Number.isFinite(pageRaw) && pageRaw > 0 ? Math.floor(pageRaw) : 1;

    const requests = await getTourRequestsByUserId(userId, {
      take,
      skip: (page - 1) * take,
    });

    return ok(res, requests, "Tour requests retrieved successfully.");
  } catch (error) {
    console.error("[getUserTourRequests]", error);
    return fail(res, 500, "Failed to retrieve tour requests.");
  }
}

// ─────────────────────────────────────────
// POST /itinerary/{tourRequestId}/dating-selections
// Select recommended dating profiles to merge into the itinerary as social blocks.
// ─────────────────────────────────────────
export async function selectDatingProfiles(req: Request, res: Response) {
  try {
    const userId = req.user?.id as string;
    const tourRequestId = req.params["tourRequestId"] as string;

    const body = req.body as { userIds?: string[] };
    const userIds = Array.isArray(body.userIds) ? body.userIds : [];

    if (!tourRequestId) return fail(res, 400, "Tour request ID is required.");
    if (!userIds.length) return fail(res, 400, "Select at least one dating profile.");

    // Dating features are gated behind KYC verification.
    try {
      await requireKYCVerification(userId);
    } catch (error) {
      if (error instanceof KYCVerificationError) {
        return fail(
          res,
          error.statusCode,
          {
            code: error.code,
            message: error.message,
            nextStep: error.currentStep,
            completedSteps: error.details.completedSteps,
            requiredSteps: error.details.requiredSteps,
          },
          { action: "COMPLETE_VERIFICATION", redirect: "/verification" },
        );
      }
      console.error("[selectDatingProfiles][KYC]", error);
      return fail(res, 500, "Failed to verify identity for casual dating.");
    }

    const selections = await selectDatingProfilesForTour(tourRequestId, userId, userIds);
    return ok(res, { selections }, "Dating selections saved to your itinerary.");
  } catch (error) {
    console.error("[selectDatingProfiles]", error);
    const code = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    if (code === "TOUR_REQUEST_NOT_FOUND") return fail(res, 404, "Tour request not found.");
    if (code === "FORBIDDEN") return fail(res, 403, "Not allowed.");
    if (code === "NO_VALID_DATING_PROFILES")
      return fail(res, 400, "None of the selected profiles have a dating profile.");
    return fail(res, 500, "Failed to save dating selections.");
  }
}

// ─────────────────────────────────────────
// GET /itinerary/{tourRequestId}/dating-selections
// List the dating profiles already merged into a tour's itinerary.
// ─────────────────────────────────────────
export async function getItineraryDatingSelections(req: Request, res: Response) {
  try {
    const tourRequestId = req.params["tourRequestId"] as string;
    if (!tourRequestId) return fail(res, 400, "Tour request ID is required.");

    const request = await prisma.tourRequest.findUnique({
      where: { id: tourRequestId },
      select: { userId: true },
    });
    if (!request) return fail(res, 404, "Tour request not found.");
    if (request.userId !== req.user?.id) return fail(res, 403, "Not allowed.");

    const selections = await getDatingSelectionsForTour(tourRequestId);
    return ok(res, { selections }, "Dating selections retrieved successfully.");
  } catch (error) {
    console.error("[getItineraryDatingSelections]", error);
    return fail(res, 500, "Failed to retrieve dating selections.");
  }
}

// ─────────────────────────────────────────
// POST /itinerary/{tourRequestId}/days/{dayNumber}/transport
// Confirm (or clear) the car rental for one itinerary day.
// ─────────────────────────────────────────
export async function selectDayTransportHandler(req: Request, res: Response) {
  try {
    const userId = req.user?.id as string;
    const tourRequestId = req.params["tourRequestId"] as string;
    const dayNumber = Number(req.params["dayNumber"]);

    if (!tourRequestId) return fail(res, 400, "Tour request ID is required.");
    if (!Number.isInteger(dayNumber) || dayNumber < 1) {
      return fail(res, 400, "dayNumber must be a positive integer.");
    }

    const body = req.body as { providerId?: string | null };
    if (!("providerId" in body)) {
      return fail(res, 400, "providerId is required (send null to clear the selection).");
    }

    const rawProviderId = body.providerId ?? null;
    if (rawProviderId !== null && typeof rawProviderId !== "string") {
      return fail(res, 400, "providerId must be a string or null.");
    }

    const result = await selectDayTransport(tourRequestId, dayNumber, userId, rawProviderId);

    return ok(
      res,
      result,
      rawProviderId
        ? "Car rental saved to your itinerary day."
        : "Car rental cleared for this itinerary day.",
    );
  } catch (error) {
    console.error("[selectDayTransport]", error);
    const code = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    if (code === "TOUR_REQUEST_NOT_FOUND") return fail(res, 404, "Tour request not found.");
    if (code === "FORBIDDEN") return fail(res, 403, "Not allowed.");
    if (code === "ITINERARY_NOT_FOUND") return fail(res, 404, "Itinerary not found.");
    if (code === "ITINERARY_DAY_NOT_FOUND") return fail(res, 404, "Itinerary day not found.");
    if (code === "DAY_NOT_TOURING") {
      return fail(res, 400, "Car rentals can only be selected for touring days.");
    }
    if (code === "INVALID_TRANSPORT_PROVIDER") {
      return fail(res, 400, "The selected provider is not a verified car rental.");
    }
    return fail(res, 500, "Failed to save the car rental selection.");
  }
}
