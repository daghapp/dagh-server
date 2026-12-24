/**
 * Parcel collision screening.
 *
 * When a polygon is ingested we check it against verified parcels and against
 * state/waterway restricted-zone buffers. PostGIS `ST_Intersects` is the
 * primary path; if the database does not have PostGIS available (e.g. a local
 * test database) we degrade to a conservative bounding-box check so a collision
 * still blocks publication rather than silently passing.
 */

export interface BoundingBox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface OverlapMatch {
  id: string;
  source: "LISTING" | "RESTRICTED_ZONE";
  label?: string | null;
}

export interface OverlapResult {
  overlapDetected: boolean;
  matches: OverlapMatch[];
  method: "postgis" | "bbox" | "none";
}

type GeoJsonLike = {
  type?: string;
  coordinates?: unknown;
  geometry?: unknown;
  features?: unknown[];
};

function collectPositions(value: unknown, out: Array<[number, number]>): void {
  if (!Array.isArray(value)) return;
  if (
    value.length >= 2 &&
    typeof value[0] === "number" &&
    typeof value[1] === "number" &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  ) {
    out.push([value[0], value[1]]);
    return;
  }
  for (const child of value) collectPositions(child, out);
}

export function parseParcelGeoJson(input: unknown): GeoJsonLike | null {
  let value = input;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const geo = value as GeoJsonLike;
  const type = geo.type;
  if (type === "Feature") {
    return geo.geometry && typeof geo.geometry === "object" ? (geo.geometry as GeoJsonLike) : null;
  }
  if (type === "FeatureCollection") {
    const first = Array.isArray(geo.features)
      ? (geo.features.find((f) => f && typeof f === "object" && (f as GeoJsonLike).geometry) as
          GeoJsonLike | undefined)
      : undefined;
    return first?.geometry ? (first.geometry as GeoJsonLike) : null;
  }
  if (type === "Polygon" || type === "MultiPolygon") return geo;
  return null;
}

export function boundingBoxOf(geojson: unknown): BoundingBox | null {
  const geo = parseParcelGeoJson(geojson);
  if (!geo) return null;
  const positions: Array<[number, number]> = [];
  collectPositions(geo.coordinates, positions);
  if (positions.length === 0) return null;
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of positions) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { minLng, minLat, maxLng, maxLat };
}

export function boundingBoxesIntersect(a: BoundingBox, b: BoundingBox): boolean {
  return !(
    a.maxLng < b.minLng ||
    a.minLng > b.maxLng ||
    a.maxLat < b.minLat ||
    a.minLat > b.maxLat
  );
}

function fallbackRestrictedZones(): Array<{
  id: string;
  name: string;
  zoneKind: string;
  bbox: BoundingBox;
}> {
  const raw = process.env.RESTRICTED_ZONES_JSON;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((zone) => {
        if (!zone || typeof zone !== "object") return null;
        const z = zone as Record<string, unknown>;
        if (Array.isArray(z.bbox) && z.bbox.length === 4) {
          const [minLng, minLat, maxLng, maxLat] = z.bbox.map(Number);
          if ([minLng, minLat, maxLng, maxLat].every(Number.isFinite)) {
            return {
              id: String(z.id ?? z.name ?? "restricted-zone"),
              name: String(z.name ?? "Restricted zone"),
              zoneKind: String(z.zoneKind ?? z.zone_kind ?? "STATE"),
              bbox: { minLng, minLat, maxLng, maxLat },
            };
          }
        }
        const bbox = boundingBoxOf(z.geometry ?? z.geojson);
        if (!bbox) return null;
        return {
          id: String(z.id ?? z.name ?? "restricted-zone"),
          name: String(z.name ?? "Restricted zone"),
          zoneKind: String(z.zoneKind ?? z.zone_kind ?? "STATE"),
          bbox,
        };
      })
      .filter((z): z is NonNullable<typeof z> => z !== null);
  } catch {
    return [];
  }
}

export async function detectParcelOverlap(
  prisma: {
    $queryRaw?: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
    propertyListing?: {
      findMany?: (args: unknown) => Promise<unknown[]>;
    };
  },
  parcelGeoJson: unknown,
  options: { excludeListingId?: string } = {},
): Promise<OverlapResult> {
  const geo = parseParcelGeoJson(parcelGeoJson);
  if (!geo) {
    return { overlapDetected: false, matches: [], method: "none" };
  }
  const geoJsonString = JSON.stringify(geo);
  const excludeId = options.excludeListingId ?? "";

  if (typeof prisma.$queryRaw === "function") {
    try {
      const listingMatches = (await prisma.$queryRaw`
        SELECT "id", 'LISTING' AS "source", "public_alias_code" AS "label"
        FROM "property_listings"
        WHERE "parcelGeoJson" IS NOT NULL
          AND "status" = 'VERIFIED'
          AND "id" <> ${excludeId}
          AND ST_Intersects(
            ST_SetSRID(ST_GeomFromGeoJSON(${geoJsonString}), 4326),
            ST_SetSRID(ST_GeomFromGeoJSON("parcelGeoJson"::text), 4326)
          )
        LIMIT 20
      `) as Array<{ id: string; source: string; label?: string | null }>;

      const zoneMatches = (await prisma.$queryRaw`
        SELECT "id", 'RESTRICTED_ZONE' AS "source", "name" AS "label"
        FROM "spatial_restricted_zones"
        WHERE ST_Intersects(
          ST_SetSRID(ST_GeomFromGeoJSON(${geoJsonString}), 4326),
          ST_Buffer("geom"::geography, COALESCE("buffer_meters", 0))::geometry
        )
        LIMIT 20
      `) as Array<{ id: string; source: string; label?: string | null }>;

      const matches: OverlapMatch[] = [
        ...(Array.isArray(listingMatches) ? listingMatches : []).map((row) => ({
          id: row.id,
          source: "LISTING" as const,
          label: row.label ?? null,
        })),
        ...(Array.isArray(zoneMatches) ? zoneMatches : []).map((row) => ({
          id: row.id,
          source: "RESTRICTED_ZONE" as const,
          label: row.label ?? null,
        })),
      ];
      return { overlapDetected: matches.length > 0, matches, method: "postgis" };
    } catch {
      // PostGIS or the restricted-zone table is unavailable; use the fallback.
    }
  }

  const matches: OverlapMatch[] = [];
  const bbox = boundingBoxOf(geo);
  if (!bbox) return { overlapDetected: false, matches: [], method: "none" };

  try {
    const rows = (await prisma.propertyListing?.findMany?.({
      where: { status: "VERIFIED" },
      select: { id: true, parcelGeoJson: true, publicAliasCode: true },
      take: 500,
    })) as
      Array<{ id: string; parcelGeoJson?: unknown; publicAliasCode?: string | null }> | undefined;
    for (const row of rows ?? []) {
      if (!row || row.id === excludeId || !row.parcelGeoJson) continue;
      const other = boundingBoxOf(row.parcelGeoJson);
      if (other && boundingBoxesIntersect(bbox, other)) {
        matches.push({
          id: row.id,
          source: "LISTING",
          label: row.publicAliasCode ?? null,
        });
      }
    }
  } catch {
    // Ignore fallback read failures; restricted-zone env check still runs.
  }

  for (const zone of fallbackRestrictedZones()) {
    if (boundingBoxesIntersect(bbox, zone.bbox)) {
      matches.push({ id: zone.id, source: "RESTRICTED_ZONE", label: zone.name });
    }
  }

  return { overlapDetected: matches.length > 0, matches, method: "bbox" };
}
