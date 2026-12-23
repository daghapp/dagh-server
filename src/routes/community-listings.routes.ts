import express from "express";
import { ok, fail } from "../helpers/response.js";
import * as svc from "../modules/listings/listings.service.js";

// ─────────────────────────────────────────
// Community property surface — mounted at /community/listings
//
// Rent and land already live in the listings module; this exposes the public,
// verified subset inside the community API so the app does not need a second
// catalogue for them. `type` is the transaction and `kind` is the asset.
// ─────────────────────────────────────────

const router = express.Router();

/**
 * @swagger
 * /community/listings:
 *   get:
 *     summary: Browse verified property listings from the community
 *     description: >
 *       Public, verified listings only. Use `type=RENT` (or `LEASE`) for
 *       rentals and `kind=LAND` for land parcels; combine them for land
 *       rentals. All filters are optional.
 *     tags: [Community]
 *     parameters:
 *       - in: query
 *         name: type
 *         schema: { type: string, enum: [SALE, RENT, LEASE] }
 *       - in: query
 *         name: kind
 *         schema: { type: string, enum: [LAND, RESIDENTIAL, COMMERCIAL, INDUSTRIAL, MIXED_USE, OTHER] }
 *       - in: query
 *         name: region
 *         schema: { type: string }
 *       - in: query
 *         name: q
 *         schema: { type: string }
 *         description: Search title, description, or region
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 20, maximum: 100 }
 *       - in: query
 *         name: offset
 *         schema: { type: integer, default: 0 }
 *     responses:
 *       200:
 *         description: "{ rows, total }"
 *       500:
 *         description: Internal server error
 */
router.get("/", async (req, res) => {
  try {
    const limit = Number(req.query.limit ?? 20);
    const offset = Number(req.query.offset ?? 0);
    const data = await svc.listListings(
      {
        region: req.query.region as string | undefined,
        type: req.query.type as string | undefined,
        kind: req.query.kind as string | undefined,
        q: req.query.q as string | undefined,
        // Always verified on the community surface.
      },
      Number.isFinite(limit) ? limit : 20,
      Number.isFinite(offset) ? offset : 0,
    );
    return ok(res, data);
  } catch (error) {
    console.error("[community.listings] list error:", error);
    return fail(res, 500, "Failed to list community listings");
  }
});

/**
 * @swagger
 * /community/listings/{id}:
 *   get:
 *     summary: Get one verified community property listing
 *     tags: [Community]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Listing
 *       404:
 *         description: Not found (or not verified)
 *       500:
 *         description: Internal server error
 */
router.get("/:id", async (req, res) => {
  try {
    const row = await svc.getVerifiedListing(req.params.id as string);
    if (!row) return fail(res, 404, "Not found");
    return ok(res, row);
  } catch (error) {
    console.error("[community.listings] get error:", error);
    return fail(res, 500, "Failed to load community listing");
  }
});

export { router };
