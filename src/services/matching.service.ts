import { prisma } from "../config/index.js";
import {
  VerificationCardStatus,
  VerificationStatus,
  type Gender,
  type LookingFor,
} from "../../generated/prisma/enums.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { haversineDistance, maxPairwiseDistance } from "../helpers/haversine.js";
import {
  canDatingInteract,
  normalizeGender,
  oppositeGenderPreference,
} from "../helpers/dating-gender.js";
import {
  TIER_VALUE,
  applyFreeMode,
  getFreeModeTierCode,
  resolveEffectiveAccess,
} from "../helpers/membership.js";
import { getDatingContactUserIds } from "./dating-contacts.service.js";
import { calculateAge } from "../helpers/age.js";

export { calculateAge };

// ─────────────────────────────────────────
// Matching engine — candidate discovery, filtering & scoring
// ─────────────────────────────────────────

export interface DiscoveryFilters {
  lookingFor?: LookingFor;
  genderPreference: Gender[];
  minAge: number;
  maxAge: number;
  maxDistanceKm: number;
  locationLat?: number | null;
  locationLng?: number | null;
  globalDiscovery?: boolean;
  // Two-way scope, applied only when globalDiscovery is false.
  countryCode?: string | null;
  region?: string | null;
  city?: string | null;
  // Tier-1 heritage filter. Empty or ["OPEN_TO_ALL"] means no filter.
  heritagePreference?: string[];
}

export interface MatchCandidate {
  userId: string;
  fullName: string;
  headline?: string | null;
  about?: string | null;
  photos: string[];
  heightCm?: number | null;
  interests: string[];
  lookingFor?: LookingFor | null;
  age: number | null;
  gender?: string | null;
  distanceKm: number | null;
  interestsOverlap: number;
  score: number;
  tierBoost: number;
  profileImage?: string | null;
  // True when the candidate is in the viewer's synced phone contacts.
  isContactMatch?: boolean;
  // Tour → dating travel fields (populated only when a travel context is supplied)
  scheduleOverlapDays?: number;
  withinGeofence?: boolean;
  availableFrom?: Date | null;
  availableTo?: Date | null;
  travelDistanceKm?: number | null;
  // Inclusive heritage, so the client can explain a match without a second call.
  heritageIdentities?: string[];
  ghanaianHeritage?: string[];
  diasporaRoots?: string[];
}

// ─────────────────────────────────────────
// Tour → dating travel context
// Derives the geofence (centroid + radius of the selected tour sites) and the
// schedule window (trip start → start + total days) from a tour request, so the
// matching engine can filter candidates by proximity and schedule overlap.
// ─────────────────────────────────────────
export interface TravelContext {
  tourRequestId: string;
  start: Date;
  end: Date;
  centerLat: number;
  centerLng: number;
  radiusKm: number;
}

const DEFAULT_GEOFENCE_RADIUS_KM = 50;

export { canDatingInteract, normalizeGender, oppositeGenderPreference };

export async function resolveTourTravelContext(
  tourRequestId: string,
  requesterId: string,
): Promise<TravelContext> {
  const tourRequest = await prisma.tourRequest.findUnique({
    where: { id: tourRequestId },
    select: {
      userId: true,
      durationDays: true,
      createdAt: true,
      selectedSites: { include: { tourSite: true } },
    },
  });

  if (!tourRequest) throw new Error("TOUR_REQUEST_NOT_FOUND");
  if (tourRequest.userId !== requesterId) throw new Error("FORBIDDEN");

  const sites = tourRequest.selectedSites.map((s) => s.tourSite);

  let centerLat = 0;
  let centerLng = 0;
  if (sites.length > 0) {
    centerLat = sites.reduce((acc, s) => acc + s.latitude, 0) / sites.length;
    centerLng = sites.reduce((acc, s) => acc + s.longitude, 0) / sites.length;
  }

  // Geofence radius is the max spread of the selected sites, with a sensible
  // floor so a single-site trip still yields nearby matches.
  const spreadKm =
    sites.length > 1
      ? maxPairwiseDistance(sites.map((s) => ({ latitude: s.latitude, longitude: s.longitude })))
      : 0;
  const radiusKm = Math.max(spreadKm, DEFAULT_GEOFENCE_RADIUS_KM);

  // Trip window: prep day + touring days + departure day, anchored on creation.
  const totalDays = tourRequest.durationDays + 2;
  const start = tourRequest.createdAt;
  const end = new Date(start.getTime() + totalDays * 24 * 60 * 60 * 1000);

  return {
    tourRequestId,
    start,
    end,
    centerLat,
    centerLng,
    radiusKm,
  };
}

// True when the candidate's availability window overlaps the tour trip window.
export function schedulesOverlap(
  availableFrom: Date | null | undefined,
  availableTo: Date | null | undefined,
  tripStart: Date,
  tripEnd: Date,
): boolean {
  // No stated availability → assume open (best-effort inclusion).
  if (!availableFrom || !availableTo) return true;
  return availableFrom <= tripEnd && availableTo >= tripStart;
}

export function dateRangeOverlapDays(
  availableFrom: Date | null | undefined,
  availableTo: Date | null | undefined,
  tripStart: Date,
  tripEnd: Date,
): number {
  if (!availableFrom || !availableTo) return 0;
  const overlapStart = availableFrom < tripStart ? tripStart : availableFrom;
  const overlapEnd = availableTo > tripEnd ? tripEnd : availableTo;
  if (overlapEnd < overlapStart) return 0;
  return Math.ceil((overlapEnd.getTime() - overlapStart.getTime()) / (24 * 60 * 60 * 1000));
}

// Membership tier → discovery boost multiplier (paid tiers rank higher).
// Single source of truth lives in helpers/membership so the access resolver and
// the boost can never disagree about which tier ranks higher.
const TIER_BOOST: Record<string, number> = TIER_VALUE;

const DEFAULT_FILTERS: Omit<DiscoveryFilters, "genderPreference"> & {
  genderPreference: Gender[];
} = {
  genderPreference: [],
  minAge: 18,
  maxAge: 99,
  maxDistanceKm: 5000,
  locationLat: null,
  locationLng: null,
  globalDiscovery: true,
};

export function resolveTierBoost(tierCode: string | null | undefined): number {
  if (!tierCode) return TIER_BOOST.FREE;
  return TIER_BOOST[tierCode] ?? TIER_BOOST.FREE;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Distance between the viewer's saved location and a candidate's saved
 * location. Returns null when either side has no coordinates — callers treat
 * that as "unknown", not as zero distance.
 */
export function distanceFromViewer(
  filters: DiscoveryFilters,
  candidateLat: number | null | undefined,
  candidateLng: number | null | undefined,
): number | null {
  if (
    filters.locationLat == null ||
    filters.locationLng == null ||
    candidateLat == null ||
    candidateLng == null
  ) {
    return null;
  }
  return haversineDistance(
    { latitude: filters.locationLat, longitude: filters.locationLng },
    { latitude: candidateLat, longitude: candidateLng },
  );
}

/** True when the viewer has opted into nearby matching with a usable center. */
export function isNearbyDiscovery(filters: DiscoveryFilters): boolean {
  return (
    filters.globalDiscovery === false && filters.locationLat != null && filters.locationLng != null
  );
}

export function scoreCandidate(
  candidate: MatchCandidate,
  filters: DiscoveryFilters,
  myInterests: string[],
  travel?: TravelContext | null,
): number {
  let score = 0;

  // Interest overlap (strongest signal)
  if (myInterests.length > 0 && candidate.interests.length > 0) {
    const overlap = candidate.interests.filter((i) => myInterests.includes(i)).length;
    score += (overlap / Math.max(myInterests.length, candidate.interests.length)) * 40;
  }

  // Age proximity (prefer center of range)
  if (candidate.age !== null) {
    const center = (filters.minAge + filters.maxAge) / 2;
    const distance = Math.abs(candidate.age - center);
    score += Math.max(0, 30 - distance * 1.5);
  }

  // Profile completeness
  const completeness =
    (candidate.photos.length > 0 ? 10 : 0) +
    (candidate.about ? 5 : 0) +
    (candidate.headline ? 5 : 0);
  score += completeness;

  // Distance scoring only applies when the user opted into nearby matching
  // (globalDiscovery === false) and has a location set.
  if (!filters.globalDiscovery) {
    if (travel && candidate.distanceKm !== null && candidate.distanceKm !== undefined) {
      score += Math.max(0, 15 - candidate.distanceKm / 20);
    } else if (
      filters.locationLat != null &&
      filters.locationLng != null &&
      candidate.distanceKm !== null
    ) {
      score += Math.max(0, 10 - candidate.distanceKm / 100);
    }
  }

  // Schedule overlap — bonus proportional to days the candidate is available
  // during the trip window. Candidates inside the geofence get a further bump.
  if (travel) {
    if ((candidate.scheduleOverlapDays ?? 0) > 0) {
      score += Math.min(candidate.scheduleOverlapDays ?? 0, 10);
    }
    if (candidate.withinGeofence) {
      score += 10;
    }
  }

  // Familiarity boost — people already in the viewer's contact book are more
  // likely to be relevant than a stranger with the same interests.
  if (candidate.isContactMatch) {
    score += 15;
  }

  // Membership boost
  score *= candidate.tierBoost;

  return Math.round(score * 100) / 100;
}

async function loadMyFilters(userId: string): Promise<{
  filters: DiscoveryFilters;
  myInterests: string[];
}> {
  const [preference, profile, me] = await Promise.all([
    prisma.discoveryPreference.findUnique({ where: { userId } }),
    prisma.datingProfile.findUnique({ where: { userId } }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { gender: true },
    }),
  ]);

  // Legal compliance: always show only the opposite gender, regardless of any
  // user-configured genderPreference.
  const genderPreference = oppositeGenderPreference(me?.gender ?? null);

  const filters: DiscoveryFilters = {
    lookingFor: preference?.lookingFor ?? undefined,
    genderPreference,
    minAge: preference?.minAge ?? DEFAULT_FILTERS.minAge,
    maxAge: preference?.maxAge ?? DEFAULT_FILTERS.maxAge,
    maxDistanceKm: preference?.maxDistanceKm ?? DEFAULT_FILTERS.maxDistanceKm,
    locationLat: preference?.locationLat ?? DEFAULT_FILTERS.locationLat,
    locationLng: preference?.locationLng ?? DEFAULT_FILTERS.locationLng,
    globalDiscovery: preference?.globalDiscovery ?? DEFAULT_FILTERS.globalDiscovery,
    countryCode: preference?.countryCode ?? null,
    region: preference?.region ?? null,
    city: preference?.city ?? null,
    heritagePreference: preference?.heritagePreference ?? [],
  };

  return { filters, myInterests: profile?.interests ?? [] };
}

/**
 * Fetch ranked discovery candidates for a user.
 * Excludes: self, users explicitly passed (PASS), blocked users, hidden profiles.
 * Sending an expression of interest (LIKE / SUPER_LIKE) does NOT remove the
 * person from the discovery queue.
 * Optionally filters by gender preference and age range.
 *
 * Ranking is computed after fetching every candidate that matches the DB-side
 * filters, then the page is sliced — so offset pagination returns the true
 * top-ranked candidates instead of ranking only the fetched page.
 */
export async function getDiscoveryCandidates(
  userId: string,
  options: {
    limit?: number;
    offset?: number;
    travel?: TravelContext | null;
    contactsOnly?: boolean;
  } = {},
): Promise<{ candidates: MatchCandidate[]; total: number }> {
  const { limit = 20, offset = 0, travel = null, contactsOnly = false } = options;
  const { filters, myInterests } = await loadMyFilters(userId);

  if (filters.genderPreference.length === 0) {
    return { candidates: [], total: 0 };
  }

  const [swipes, blocks, contactUserIds] = await Promise.all([
    prisma.userSwipe.findMany({
      where: { swiperId: userId, direction: "PASS" },
      select: { targetId: true },
    }),
    prisma.userBlock.findMany({
      where: {
        OR: [{ blockerId: userId }, { blockedId: userId }],
      },
      select: { blockerId: true, blockedId: true },
    }),
    getDatingContactUserIds(userId),
  ]);

  const excludedIds = new Set<string>([
    userId,
    ...swipes.map((s) => s.targetId),
    ...blocks.map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId)),
  ]);

  const today = new Date();
  // Someone aged exactly maxAge today was born on (today - maxAge years). The
  // lower bound is one day after (today - (maxAge + 1) years), which excludes
  // people who turn maxAge + 1 today while still including everyone younger.
  const oldestAllowed = new Date(today);
  oldestAllowed.setFullYear(oldestAllowed.getFullYear() - filters.maxAge - 1);
  oldestAllowed.setDate(oldestAllowed.getDate() + 1);
  const youngestAllowed = new Date(today);
  youngestAllowed.setFullYear(youngestAllowed.getFullYear() - filters.minAge);

  const ageFilter =
    filters.minAge > 18 || filters.maxAge < 99
      ? {
          OR: [
            { dateOfBirth: null },
            {
              dateOfBirth: {
                gte: oldestAllowed,
                lte: youngestAllowed,
              },
            },
          ],
        }
      : {};

  // Two-way discovery scope. Only applied when the user turned global discovery
  // off, and each dimension is optional. locationName is matched as well so
  // people who saved a free-text location before these columns existed are not
  // silently excluded.
  const scopeFilters: Prisma.UserWhereInput[] = [];
  if (!filters.globalDiscovery) {
    if (filters.countryCode) {
      scopeFilters.push({
        datingProfile: {
          discoveryPreference: {
            is: { countryCode: { equals: filters.countryCode, mode: "insensitive" } },
          },
        },
      });
    }
    if (filters.region) {
      scopeFilters.push({
        datingProfile: {
          discoveryPreference: {
            is: {
              OR: [
                { region: { contains: filters.region, mode: "insensitive" } },
                { locationName: { contains: filters.region, mode: "insensitive" } },
              ],
            },
          },
        },
      });
    }
    if (filters.city) {
      scopeFilters.push({
        datingProfile: {
          discoveryPreference: {
            is: {
              OR: [
                { city: { contains: filters.city, mode: "insensitive" } },
                { locationName: { contains: filters.city, mode: "insensitive" } },
              ],
            },
          },
        },
      });
    }
  }

  // Heritage is a soft preference, not a wall: someone who has not filled it in
  // stays discoverable, and OPEN_TO_ALL means no filtering at all.
  const heritagePreferred = filters.heritagePreference ?? [];
  const heritageFilter =
    heritagePreferred.length > 0 && !heritagePreferred.includes("OPEN_TO_ALL")
      ? [
          {
            datingProfile: {
              OR: [
                { heritageIdentities: { hasSome: heritagePreferred } },
                { heritageIdentities: { isEmpty: true } },
              ],
            },
          },
        ]
      : [];

  const where = {
    id: {
      notIn: [...excludedIds],
      ...(contactsOnly ? { in: [...contactUserIds] } : {}),
    },
    accountStatus: "ACTIVE" as const,
    gender: { in: filters.genderPreference },
    ...ageFilter,
    AND: [
      ...scopeFilters,
      ...heritageFilter,
      { datingProfile: { isNot: null } },
      // Intent filter: keep candidates whose stated intent matches the viewer's
      // preference. Profiles that have not stated an intent stay in the pool so
      // an incomplete profile is not hidden from everyone.
      ...(filters.lookingFor
        ? [
            {
              datingProfile: {
                OR: [{ lookingFor: filters.lookingFor }, { lookingFor: null }],
              },
            },
          ]
        : []),
      {
        datingProfile: {
          OR: [
            { discoveryPreference: null },
            { discoveryPreference: { is: { showProfile: true } } },
          ],
        },
      },
      // Verified for dating either through the full ProfileVerification KYC
      // record or through an APPROVED, unexpired reusable vault card. The gate
      // in requireKYCVerification accepts the same two sources.
      {
        OR: [
          {
            profile: {
              is: {
                profileVerification: {
                  is: {
                    phone_number_verified: true,
                    AND: [
                      {
                        OR: [
                          { bio_profile_verification: true },
                          { faceStatus: VerificationStatus.APPROVED },
                        ],
                      },
                      {
                        OR: [
                          { document_verification: true },
                          { documentStatus: VerificationStatus.APPROVED },
                          { bioDataStatus: VerificationStatus.APPROVED },
                        ],
                      },
                    ],
                  },
                },
              },
            },
          },
          {
            cardLinks: {
              some: {
                card: {
                  status: VerificationCardStatus.APPROVED,
                  OR: [{ expiryDate: null }, { expiryDate: { gt: today } }],
                },
              },
            },
          },
        ],
      },
    ],
  };

  // Fetch every matching candidate (projected columns only), rank in memory,
  // then paginate — DB-side take/skip would rank a subset, not the whole pool.
  const users = await prisma.user.findMany({
    where,
    orderBy: { lastActiveAt: "desc" },
    select: {
      id: true,
      fullName: true,
      gender: true,
      dateOfBirth: true,
      lastActiveAt: true,
      datingProfile: {
        select: {
          headline: true,
          about: true,
          photos: true,
          heightCm: true,
          interests: true,
          lookingFor: true,
          travelLocationLat: true,
          travelLocationLng: true,
          availableFrom: true,
          availableTo: true,
          heritageIdentities: true,
          ghanaianHeritage: true,
          diasporaRoots: true,
          discoveryPreference: {
            select: { locationLat: true, locationLng: true },
          },
        },
      },
      subscription: { select: { tierCode: true, status: true, endDate: true } },
      // Comped access is resolved in-batch from these rows rather than with a
      // per-candidate lookup, which would be N+1 across the whole pool.
      accessGrants: {
        select: {
          id: true,
          tierCode: true,
          includePaidPerks: true,
          startDate: true,
          endDate: true,
          revokedAt: true,
          createdAt: true,
        },
      },
      profile: { select: { bio_profile_image_url: true } },
    },
  });

  const now = new Date();
  // Resolved once per request, not per candidate: free mode applies to the whole
  // pool, and a per-candidate lookup would be an N+1 against every candidate.
  const freeModeTier = await getFreeModeTierCode();

  const ranked = users
    .map((u) => {
      const candidateGender = normalizeGender(u.gender);
      if (!candidateGender || !filters.genderPreference.includes(candidateGender)) return null;

      const profile = u.datingProfile!;
      const age = calculateAge(u.dateOfBirth);

      // Candidate proximity to the trip geofence (when a travel context is given).
      let travelDistanceKm: number | null = null;
      let withinGeofence = false;
      if (
        travel &&
        profile.travelLocationLat != null &&
        profile.travelLocationLng != null &&
        travel.centerLat != null
      ) {
        travelDistanceKm = haversineDistance(
          { latitude: travel.centerLat, longitude: travel.centerLng },
          { latitude: profile.travelLocationLat, longitude: profile.travelLocationLng },
        );
        withinGeofence = travelDistanceKm <= travel.radiusKm;
      }

      // Schedule overlap with the trip window.
      const scheduleOverlapDays = travel
        ? dateRangeOverlapDays(profile.availableFrom, profile.availableTo, travel.start, travel.end)
        : 0;
      const overlaps = travel
        ? schedulesOverlap(profile.availableFrom, profile.availableTo, travel.start, travel.end)
        : true;

      // Static distance is only meaningful in nearby mode. Travel mode keeps
      // using the trip geofence distance, which is computed above.
      const nearby = !travel && isNearbyDiscovery(filters);
      const staticDistanceKm = nearby
        ? distanceFromViewer(
            filters,
            profile.discoveryPreference?.locationLat,
            profile.discoveryPreference?.locationLng,
          )
        : null;
      const distanceKm = travel ? travelDistanceKm : staticDistanceKm;

      // Nearby discovery is opt-in: when enabled, candidates without coordinates
      // cannot be shown as nearby and candidates beyond the radius are excluded.
      const withinRange = !nearby || (distanceKm !== null && distanceKm <= filters.maxDistanceKm);

      const baseCandidate: MatchCandidate = {
        userId: u.id,
        fullName: u.fullName,
        headline: profile.headline,
        about: profile.about,
        photos: profile.photos,
        heightCm: profile.heightCm,
        interests: profile.interests,
        lookingFor: profile.lookingFor,
        age,
        gender: u.gender,
        // In global discovery distance is not computed; nearby mode uses the
        // saved locations, while travel mode supplies the geofence distance.
        distanceKm,
        interestsOverlap: profile.interests.filter((i) => myInterests.includes(i)).length,
        score: 0,
        // Rank by the perks tier, so a comp granted without includePaidPerks
        // resolves to FREE and does not outrank a paying member. Free mode lifts
        // the whole pool, which is why it is applied here rather than inside
        // resolveEffectiveAccess.
        tierBoost: resolveTierBoost(
          applyFreeMode(
            resolveEffectiveAccess({ subscription: u.subscription, grants: u.accessGrants, now }),
            freeModeTier,
          ).perksTierCode,
        ),
        profileImage: u.profile?.bio_profile_image_url ?? null,
        isContactMatch: contactUserIds.has(u.id),
        scheduleOverlapDays,
        withinGeofence,
        availableFrom: profile.availableFrom,
        availableTo: profile.availableTo,
        travelDistanceKm,
        heritageIdentities: profile.heritageIdentities,
        ghanaianHeritage: profile.ghanaianHeritage,
        diasporaRoots: profile.diasporaRoots,
      };

      baseCandidate.score = scoreCandidate(baseCandidate, filters, myInterests, travel);

      return { baseCandidate, overlaps, withinRange };
    })
    .filter((row) => row !== null);

  // Travel mode keeps only schedule-overlapping candidates; nearby mode keeps
  // only candidates inside the radius (unknown coordinates are excluded).
  const filtered = ranked.filter((r) => r.overlaps && r.withinRange).map((r) => r.baseCandidate);

  filtered.sort((a, b) => b.score - a.score);

  const total = filtered.length;
  const candidates = filtered.slice(offset, offset + limit);

  return { candidates, total };
}
