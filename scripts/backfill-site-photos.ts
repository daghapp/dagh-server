/**
 * Backfill hero photos for tour sites that still use a Wikimedia Maps
 * placeholder, sourcing real photos from Google Places and storing them in
 * Cloudinary (the only image host the app's proxy already trusts).
 *
 * Matching is conservative: a candidate must be inside Ghana's bounding box
 * and within MAX_MATCH_KM of the site's own coordinates, otherwise the site
 * keeps its map image. Nothing is written in --dry-run mode.
 *
 * Usage:
 *   DATABASE_URL="postgresql://..." GOOGLE_PLACES_API_KEY="..." \
 *   CLOUDINARY_CLOUD_NAME=... CLOUDINARY_API_KEY=... CLOUDINARY_API_SECRET=... \
 *   npx tsx scripts/backfill-site-photos.ts --dry-run
 */
import { pathToFileURL } from "node:url";
import { prisma } from "../src/config/index.js";
import cloudinary from "../src/config/cloudinary.js";

const PLACES_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText";
const PLACES_PHOTO_URL = "https://places.googleapis.com/v1";
const MAX_MATCH_KM = 75;
const PHOTO_MAX_WIDTH = 1600;
const REQUEST_DELAY_MS = 250;

// Ghana bounding box (slightly padded to include coastal and border towns).
const GHANA = { minLat: 4.5, maxLat: 11.4, minLng: -3.4, maxLng: 1.3 };

interface Site {
  id: string;
  name: string;
  region: string;
  latitude: number;
  longitude: number;
  imageUrl: string | null;
}

interface PlaceCandidate {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  photos?: Array<{ name: string }>;
}

function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function inGhana(lat: number, lng: number): boolean {
  return lat >= GHANA.minLat && lat <= GHANA.maxLat && lng >= GHANA.minLng && lng <= GHANA.maxLng;
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function withRetry<T>(label: string, fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt === attempts) break;
      console.warn(`[retry ${attempt}/${attempts - 1}] ${label}:`, (error as Error).message);
      await sleep(1000 * attempt);
    }
  }
  throw lastError;
}

async function searchPlace(site: Site, apiKey: string): Promise<PlaceCandidate | null> {
  const res = await fetch(PLACES_SEARCH_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask":
        "places.id,places.displayName,places.formattedAddress,places.location,places.photos",
    },
    body: JSON.stringify({ textQuery: `${site.name}, Ghana`, maxResultCount: 5 }),
  });
  if (!res.ok) {
    throw new Error(`Places search ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = (await res.json()) as { places?: PlaceCandidate[] };

  const ranked = (data.places ?? [])
    .map((place) => {
      const lat = place.location?.latitude;
      const lng = place.location?.longitude;
      if (lat === undefined || lng === undefined) return null;
      if (!inGhana(lat, lng)) return null;
      return { place, km: haversineKm(site.latitude, site.longitude, lat, lng) };
    })
    .filter((entry): entry is { place: PlaceCandidate; km: number } => entry !== null)
    .sort((a, b) => a.km - b.km);

  const best = ranked[0];
  if (!best || best.km > MAX_MATCH_KM) return null;
  return best.place;
}

async function fetchPlacePhoto(photoName: string, apiKey: string): Promise<Buffer> {
  const url = `${PLACES_PHOTO_URL}/${photoName}/media?maxWidthPx=${PHOTO_MAX_WIDTH}`;
  const res = await fetch(url, {
    headers: { "X-Goog-Api-Key": apiKey },
  });
  if (!res.ok) {
    throw new Error(`Places photo ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

function uploadToCloudinary(buffer: Buffer, publicId: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "tour-sites",
        public_id: publicId,
        overwrite: true,
        invalidate: true,
        resource_type: "image",
      },
      (error, result) => {
        if (error || !result) return reject(error ?? new Error("Cloudinary upload failed"));
        resolve(result.secure_url);
      },
    );
    stream.end(buffer);
  });
}

export async function backfillSitePhotos(dryRun = process.argv.includes("--dry-run")) {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) throw new Error("GOOGLE_PLACES_API_KEY is required");

  const sites = (await prisma.tourSite.findMany({
    where: { imageUrl: { startsWith: "https://maps.wikimedia.org" } },
    select: {
      id: true,
      name: true,
      region: true,
      latitude: true,
      longitude: true,
      imageUrl: true,
    },
    orderBy: { name: "asc" },
  })) as Site[];

  console.log(`${dryRun ? "[dry-run] " : ""}Checking ${sites.length} map-only sites...`);

  const matched: Array<{ site: Site; place: PlaceCandidate }> = [];
  const unmatched: Site[] = [];

  for (const site of sites) {
    try {
      const place = await withRetry(`search ${site.name}`, () => searchPlace(site, apiKey));
      if (place?.photos?.length) {
        matched.push({ site, place });
        console.log(`MATCH ${site.name} -> ${place.displayName?.text ?? place.id}`);
      } else {
        unmatched.push(site);
        console.log(`  miss ${site.name} (${place ? "no photo" : "no close match"})`);
      }
    } catch (error) {
      unmatched.push(site);
      console.error(`  error ${site.name}:`, (error as Error).message);
    }
    await sleep(REQUEST_DELAY_MS);
  }

  const results: Array<{ name: string; url: string }> = [];

  if (!dryRun) {
    for (const { site, place } of matched) {
      const photoName = place.photos![0].name;
      try {
        const buffer = await withRetry(`photo ${site.name}`, () =>
          fetchPlacePhoto(photoName, apiKey),
        );
        const publicId = slug(site.name);
        const secureUrl = await withRetry(`upload ${site.name}`, () =>
          uploadToCloudinary(buffer, publicId),
        );

        await prisma.tourSite.update({
          where: { id: site.id },
          data: { imageUrl: secureUrl, imageCredit: "Google Places" },
        });
        await prisma.sitePhoto.updateMany({
          where: { tourSiteId: site.id, publicId: `seed-gallery:${site.name}` },
          data: { url: secureUrl, thumbUrl: secureUrl },
        });

        results.push({ name: site.name, url: secureUrl });
        console.log(`SAVED ${site.name} -> ${secureUrl}`);
      } catch (error) {
        console.error(`  failed ${site.name}:`, (error as Error).message);
      }
      await sleep(REQUEST_DELAY_MS);
    }
  }

  console.log("");
  console.log(`Sites checked:   ${sites.length}`);
  console.log(`Matched places:  ${matched.length}`);
  console.log(`No match:        ${unmatched.length}`);
  if (!dryRun) console.log(`Saved:           ${results.length}`);
  if (unmatched.length > 0) {
    console.log(`Unmatched: ${unmatched.map((site) => site.name).join(", ")}`);
  }
  if (results.length > 0) {
    console.log("\nSeed overrides (replace the map entry for each site):");
    console.log(JSON.stringify(results, null, 2));
  }

  return { matched, unmatched, results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  backfillSitePhotos()
    .catch((error) => {
      console.error("Site photo backfill failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
