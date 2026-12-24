import { describe, it, expect, vi, afterEach } from "vitest";
import {
  boundingBoxOf,
  boundingBoxesIntersect,
  detectParcelOverlap,
  parseParcelGeoJson,
} from "../src/helpers/parcel-overlap.js";

const SQUARE = {
  type: "Polygon",
  coordinates: [
    [
      [-0.2, 5.6],
      [-0.1, 5.6],
      [-0.1, 5.7],
      [-0.2, 5.7],
      [-0.2, 5.6],
    ],
  ],
};

const OVERLAPPING = {
  type: "Polygon",
  coordinates: [
    [
      [-0.15, 5.65],
      [-0.05, 5.65],
      [-0.05, 5.75],
      [-0.15, 5.75],
      [-0.15, 5.65],
    ],
  ],
};

const DISJOINT = {
  type: "Polygon",
  coordinates: [
    [
      [1.0, 9.0],
      [1.1, 9.0],
      [1.1, 9.1],
      [1.0, 9.1],
      [1.0, 9.0],
    ],
  ],
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("parcel geometry helpers", () => {
  it("parses Feature and FeatureCollection polygons", () => {
    expect(parseParcelGeoJson({ type: "Feature", geometry: SQUARE })?.type).toBe("Polygon");
    expect(
      parseParcelGeoJson({ type: "FeatureCollection", features: [{ geometry: SQUARE }] })?.type,
    ).toBe("Polygon");
    expect(parseParcelGeoJson("not-json")).toBeNull();
    expect(parseParcelGeoJson({ type: "Point", coordinates: [1, 2] })).toBeNull();
  });

  it("computes and intersects bounding boxes", () => {
    const a = boundingBoxOf(SQUARE)!;
    const b = boundingBoxOf(OVERLAPPING)!;
    const c = boundingBoxOf(DISJOINT)!;

    expect(a).toEqual({ minLng: -0.2, minLat: 5.6, maxLng: -0.1, maxLat: 5.7 });
    expect(boundingBoxesIntersect(a, b)).toBe(true);
    expect(boundingBoxesIntersect(a, c)).toBe(false);
  });
});

describe("detectParcelOverlap fallback", () => {
  it("flags verified parcel collisions when PostGIS is unavailable", async () => {
    const prisma = {
      propertyListing: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: "existing-1", parcelGeoJson: OVERLAPPING, publicAliasCode: "SDR-PROP-1234" },
          ]),
      },
    };

    const result = await detectParcelOverlap(prisma, SQUARE, { excludeListingId: "new" });

    expect(result.overlapDetected).toBe(true);
    expect(result.method).toBe("bbox");
    expect(result.matches[0]).toMatchObject({
      id: "existing-1",
      source: "LISTING",
      label: "SDR-PROP-1234",
    });
  });

  it("flags state/waterway restricted-zone buffer collisions", async () => {
    vi.stubEnv(
      "RESTRICTED_ZONES_JSON",
      JSON.stringify([
        {
          id: "zone-water",
          name: "Densu river buffer",
          zoneKind: "WATERWAY",
          bbox: [-0.25, 5.5, -0.05, 5.65],
        },
      ]),
    );
    const prisma = { propertyListing: { findMany: vi.fn().mockResolvedValue([]) } };

    const result = await detectParcelOverlap(prisma, SQUARE);

    expect(result.overlapDetected).toBe(true);
    expect(result.matches).toEqual([
      { id: "zone-water", source: "RESTRICTED_ZONE", label: "Densu river buffer" },
    ]);
  });

  it("returns no collision for a disjoint parcel", async () => {
    const prisma = {
      propertyListing: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: "existing-1", parcelGeoJson: SQUARE, publicAliasCode: "SDR-PROP-1234" },
          ]),
      },
    };

    const result = await detectParcelOverlap(prisma, DISJOINT);

    expect(result.overlapDetected).toBe(false);
    expect(result.matches).toEqual([]);
  });

  it("prefers PostGIS ST_Intersects when raw queries succeed", async () => {
    const prisma = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ id: "l1", source: "LISTING", label: "SDR-PROP-0001" }])
        .mockResolvedValueOnce([]),
      propertyListing: { findMany: vi.fn() },
    };

    const result = await detectParcelOverlap(prisma, SQUARE);

    expect(result.method).toBe("postgis");
    expect(result.overlapDetected).toBe(true);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(prisma.propertyListing.findMany).not.toHaveBeenCalled();
  });
});
